from __future__ import annotations

from urllib.parse import urlparse

from fastapi import status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.messages import raise_app_error
from backend.app.core.network_policy import NetworkTargetError, validate_base_url
from backend.app.core.secret_store import decrypt_json, encrypt_json, encrypt_secret
from backend.app.core.security import utcnow
from backend.app.models.enums import ModelGrantEffect, PermissionGroup
from backend.app.models.model_provider import (
    ExternalDataConsent,
    ModelPluginGrant,
    ModelPluginGrantUser,
    ModelProfile,
    ModelProviderConnection,
    ModelUserPluginPreference,
)
from backend.app.models.plugin import InstalledPlugin
from backend.app.models.user import User
from backend.app.schemas.model_provider import (
    AvailableModelProfileRead,
    ModelPluginGrantRead,
    ModelPluginGrantUpdate,
    ModelPreferenceUpdate,
    ModelProfileCreate,
    ModelProfileRead,
    ModelProfileUpdate,
    ModelProviderBundleRead,
    ModelProviderConnectionCreate,
    ModelProviderConnectionRead,
    ModelProviderConnectionUpdate,
)


def list_personal_provider_bundles(db: Session, user: User) -> list[ModelProviderBundleRead]:
    records = _connection_query(db).where(
        ModelProviderConnection.owner_user_id == user.id,
        ModelProviderConnection.deleted_at.is_(None),
    )
    return [_serialize_bundle(record) for record in db.scalars(records.order_by(ModelProviderConnection.name)).all()]


def list_shared_provider_bundles(db: Session) -> list[ModelProviderBundleRead]:
    records = _connection_query(db).where(
        ModelProviderConnection.owner_user_id.is_(None),
        ModelProviderConnection.deleted_at.is_(None),
    )
    return [_serialize_bundle(record) for record in db.scalars(records.order_by(ModelProviderConnection.name)).all()]


def create_provider_connection(
    db: Session,
    actor: User,
    payload: ModelProviderConnectionCreate,
    *,
    shared: bool,
) -> ModelProviderBundleRead:
    _validate_connection_policy(payload, shared=shared)
    now = utcnow()
    record = ModelProviderConnection(
        owner_user_id=None if shared else actor.id,
        created_by_user_id=actor.id,
        name=payload.name.strip(),
        adapter_type="openai_compatible",
        base_url=_normalized_base_url(payload),
        api_key_encrypted=encrypt_secret(payload.api_key),
        api_key_env_var=payload.api_key_env_var if shared else None,
        custom_headers_encrypted=encrypt_json(payload.custom_headers),
        models_path=payload.models_path,
        chat_completions_path=payload.chat_completions_path,
        allow_private_network=payload.allow_private_network if shared else False,
        allow_insecure_http=payload.allow_insecure_http if shared else False,
        verify_tls=payload.verify_tls,
        is_enabled=payload.is_enabled,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    db.add(record)
    db.commit()
    return _serialize_bundle(_reload_connection(db, record.id))


def update_provider_connection(
    db: Session,
    actor: User,
    connection_id: int,
    payload: ModelProviderConnectionUpdate,
    *,
    shared: bool,
) -> ModelProviderBundleRead:
    record = get_managed_connection(db, actor, connection_id, shared=shared)
    _validate_connection_policy(payload, shared=shared)
    record.name = payload.name.strip()
    record.base_url = _normalized_base_url(payload)
    record.api_key_env_var = payload.api_key_env_var if shared else None
    record.models_path = payload.models_path
    record.chat_completions_path = payload.chat_completions_path
    record.allow_private_network = payload.allow_private_network if shared else False
    record.allow_insecure_http = payload.allow_insecure_http if shared else False
    record.verify_tls = payload.verify_tls
    record.is_enabled = payload.is_enabled
    if payload.clear_api_key:
        record.api_key_encrypted = None
    elif payload.api_key:
        record.api_key_encrypted = encrypt_secret(payload.api_key)
    if payload.clear_custom_headers:
        record.custom_headers_encrypted = None
    elif payload.custom_headers:
        record.custom_headers_encrypted = encrypt_json(payload.custom_headers)
    record.revision += 1
    record.updated_at = utcnow()
    _invalidate_consents(db, connection_id=record.id)
    db.commit()
    return _serialize_bundle(_reload_connection(db, record.id))


def soft_delete_provider_connection(
    db: Session,
    actor: User,
    connection_id: int,
    *,
    shared: bool,
) -> None:
    record = get_managed_connection(db, actor, connection_id, shared=shared)
    now = utcnow()
    record.is_enabled = False
    record.deleted_at = now
    record.api_key_encrypted = None
    record.custom_headers_encrypted = None
    record.updated_at = now
    record.revision += 1
    for profile in record.profiles:
        profile.is_enabled = False
        profile.deleted_at = now
        profile.updated_at = now
        profile.revision += 1
    db.commit()


def create_model_profile(
    db: Session,
    actor: User,
    connection_id: int,
    payload: ModelProfileCreate,
    *,
    shared: bool,
) -> ModelProfileRead:
    connection = get_managed_connection(db, actor, connection_id, shared=shared)
    now = utcnow()
    profile = ModelProfile(
        connection_id=connection.id,
        name=payload.name.strip(),
        model_id=payload.model_id.strip(),
        capability_overrides=dict(payload.capability_overrides),
        fetched_capabilities={},
        default_parameters=dict(payload.default_parameters),
        extra_body=dict(payload.extra_body),
        input_price_per_million=payload.input_price_per_million,
        cached_input_price_per_million=payload.cached_input_price_per_million,
        output_price_per_million=payload.output_price_per_million,
        max_concurrency=payload.max_concurrency,
        requests_per_minute=payload.requests_per_minute,
        queue_timeout_seconds=payload.queue_timeout_seconds,
        connect_timeout_seconds=payload.connect_timeout_seconds,
        read_timeout_seconds=payload.read_timeout_seconds,
        connect_retries=payload.connect_retries,
        http_retries=payload.http_retries,
        read_timeout_retries=payload.read_timeout_retries,
        daily_operation_limit=payload.daily_operation_limit,
        daily_request_limit=payload.daily_request_limit,
        daily_token_limit=payload.daily_token_limit,
        daily_cost_limit=payload.daily_cost_limit,
        privacy_notice_enabled=payload.privacy_notice_enabled,
        privacy_notice=payload.privacy_notice,
        is_enabled=payload.is_enabled,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return serialize_model_profile(profile)


def update_model_profile(
    db: Session,
    actor: User,
    profile_id: int,
    payload: ModelProfileUpdate,
    *,
    shared: bool,
) -> ModelProfileRead:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    for field in (
        "input_price_per_million",
        "cached_input_price_per_million",
        "output_price_per_million",
        "max_concurrency",
        "requests_per_minute",
        "queue_timeout_seconds",
        "connect_timeout_seconds",
        "read_timeout_seconds",
        "connect_retries",
        "http_retries",
        "read_timeout_retries",
        "daily_operation_limit",
        "daily_request_limit",
        "daily_token_limit",
        "daily_cost_limit",
        "privacy_notice_enabled",
        "privacy_notice",
        "is_enabled",
    ):
        setattr(profile, field, getattr(payload, field))
    profile.name = payload.name.strip()
    profile.model_id = payload.model_id.strip()
    profile.capability_overrides = dict(payload.capability_overrides)
    profile.default_parameters = dict(payload.default_parameters)
    profile.extra_body = dict(payload.extra_body)
    profile.revision += 1
    profile.updated_at = utcnow()
    _invalidate_consents(db, profile_id=profile.id)
    db.commit()
    db.refresh(profile)
    return serialize_model_profile(profile)


def update_model_profile_enabled(
    db: Session,
    actor: User,
    profile_id: int,
    is_enabled: bool,
    *,
    shared: bool,
) -> ModelProfileRead:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    if profile.is_enabled == is_enabled:
        return serialize_model_profile(profile)
    profile.is_enabled = is_enabled
    profile.revision += 1
    profile.updated_at = utcnow()
    _invalidate_consents(db, profile_id=profile.id)
    db.commit()
    db.refresh(profile)
    return serialize_model_profile(profile)


def soft_delete_model_profile(
    db: Session,
    actor: User,
    profile_id: int,
    *,
    shared: bool,
) -> None:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    profile.is_enabled = False
    profile.deleted_at = utcnow()
    profile.updated_at = utcnow()
    profile.revision += 1
    db.commit()


def list_model_grants(db: Session, actor: User, profile_id: int, *, shared: bool) -> list[ModelPluginGrantRead]:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    grants = db.scalars(
        select(ModelPluginGrant)
        .options(selectinload(ModelPluginGrant.user_rules))
        .where(ModelPluginGrant.model_profile_id == profile.id)
        .order_by(ModelPluginGrant.plugin_id)
    ).all()
    return [serialize_model_grant(grant) for grant in grants]


def upsert_model_grant(
    db: Session,
    actor: User,
    profile_id: int,
    payload: ModelPluginGrantUpdate,
    *,
    shared: bool,
) -> ModelPluginGrantRead:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    if db.scalar(select(InstalledPlugin.id).where(InstalledPlugin.plugin_id == payload.plugin_id)) is None:
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.plugin.not_found", plugin_id=payload.plugin_id)
    if not shared:
        if payload.permission_groups or payload.denied_user_ids or set(payload.allowed_user_ids) - {actor.id}:
            raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.personal_grant_scope")
        allowed_user_ids = [actor.id]
        denied_user_ids: list[int] = []
        permission_groups: list[str] = []
    else:
        allowed_user_ids = list(dict.fromkeys(payload.allowed_user_ids))
        denied_user_ids = list(dict.fromkeys(payload.denied_user_ids))
        permission_groups = [item.value for item in dict.fromkeys(payload.permission_groups)]
        _validate_users(db, allowed_user_ids + denied_user_ids)

    grant = db.scalar(
        select(ModelPluginGrant)
        .options(selectinload(ModelPluginGrant.user_rules))
        .where(
            ModelPluginGrant.model_profile_id == profile.id,
            ModelPluginGrant.plugin_id == payload.plugin_id,
        )
    )
    now = utcnow()
    if grant is None:
        grant = ModelPluginGrant(
            model_profile_id=profile.id,
            plugin_id=payload.plugin_id,
            created_by_user_id=actor.id,
            created_at=now,
            updated_at=now,
        )
        db.add(grant)
        db.flush()
    grant.permission_groups = permission_groups
    grant.is_default = payload.is_default
    grant.daily_operation_limit = payload.daily_operation_limit
    grant.daily_request_limit = payload.daily_request_limit
    grant.daily_token_limit = payload.daily_token_limit
    grant.daily_cost_limit = payload.daily_cost_limit
    grant.per_user_daily_operation_limit = payload.per_user_daily_operation_limit
    grant.per_user_daily_request_limit = payload.per_user_daily_request_limit
    grant.per_user_daily_token_limit = payload.per_user_daily_token_limit
    grant.per_user_daily_cost_limit = payload.per_user_daily_cost_limit
    grant.updated_at = now
    _replace_grant_user_rules(grant, allowed_user_ids, denied_user_ids)
    if payload.is_default:
        _clear_other_defaults(db, grant, owner_user_id=profile.connection.owner_user_id)
    db.commit()
    db.refresh(grant)
    return serialize_model_grant(grant)


def delete_model_grant(db: Session, actor: User, profile_id: int, plugin_id: str, *, shared: bool) -> None:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    grant = db.scalar(
        select(ModelPluginGrant).where(
            ModelPluginGrant.model_profile_id == profile.id,
            ModelPluginGrant.plugin_id == plugin_id,
        )
    )
    if grant is None:
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.model.grant_not_found")
    db.delete(grant)
    db.commit()


def list_available_model_profiles(db: Session, user: User, plugin_id: str) -> list[AvailableModelProfileRead]:
    grants = db.scalars(
        select(ModelPluginGrant)
        .options(
            selectinload(ModelPluginGrant.user_rules),
            selectinload(ModelPluginGrant.profile).selectinload(ModelProfile.connection),
        )
        .where(ModelPluginGrant.plugin_id == plugin_id)
    ).all()
    preference = db.scalar(
        select(ModelUserPluginPreference).where(
            ModelUserPluginPreference.user_id == user.id,
            ModelUserPluginPreference.plugin_id == plugin_id,
        )
    )
    consents = {
        item.model_profile_id: item
        for item in db.scalars(
            select(ExternalDataConsent).where(
                ExternalDataConsent.user_id == user.id,
                ExternalDataConsent.plugin_id == plugin_id,
            )
        ).all()
    }
    available: list[AvailableModelProfileRead] = []
    for grant in grants:
        profile = grant.profile
        connection = profile.connection
        if profile.deleted_at or connection.deleted_at or not profile.is_enabled or not connection.is_enabled:
            continue
        if not _grant_allows_user(grant, user, connection.owner_user_id):
            continue
        privacy_enabled = profile.privacy_notice_enabled
        if privacy_enabled is None:
            privacy_enabled = bool(connection.is_shared)
        consent = consents.get(profile.id)
        consented = not privacy_enabled or bool(
            consent
            and consent.connection_revision == connection.revision
            and consent.profile_revision == profile.revision
        )
        available.append(
            AvailableModelProfileRead(
                id=profile.id,
                connection_name=connection.name,
                profile_name=profile.name,
                model_id=profile.model_id,
                is_shared=connection.is_shared,
                is_default=bool(preference and preference.model_profile_id == profile.id) or grant.is_default,
                revision=profile.revision,
                effective_capabilities=_effective_capabilities(profile),
                target_host=urlparse(connection.base_url).hostname or connection.base_url,
                privacy_notice_enabled=privacy_enabled,
                privacy_notice=profile.privacy_notice,
                consent_required=privacy_enabled,
                consented=consented,
            )
        )
    return sorted(available, key=lambda item: (not item.is_default, item.connection_name, item.profile_name))


def resolve_available_model_profile_id(
    db: Session,
    user: User,
    plugin_id: str,
    *,
    requested_profile_id: int | None = None,
) -> int:
    available = list_available_model_profiles(db, user, plugin_id)
    by_id = {item.id: item for item in available}
    if requested_profile_id is not None:
        if requested_profile_id not in by_id:
            raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.profile_unavailable")
        return requested_profile_id

    preference = db.scalar(
        select(ModelUserPluginPreference).where(
            ModelUserPluginPreference.user_id == user.id,
            ModelUserPluginPreference.plugin_id == plugin_id,
        )
    )
    if preference is not None and preference.model_profile_id in by_id:
        return preference.model_profile_id

    personal_defaults = [item.id for item in available if not item.is_shared and item.is_default]
    if len(personal_defaults) == 1:
        return personal_defaults[0]
    shared_defaults = [item.id for item in available if item.is_shared and item.is_default]
    if len(shared_defaults) == 1:
        return shared_defaults[0]
    if len(available) == 1:
        return available[0].id
    if not available:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.profile_unavailable")
    raise_app_error(status.HTTP_409_CONFLICT, "error.model.profile_selection_required")


def update_model_preference(
    db: Session,
    user: User,
    plugin_id: str,
    payload: ModelPreferenceUpdate,
) -> AvailableModelProfileRead:
    available = {item.id: item for item in list_available_model_profiles(db, user, plugin_id)}
    selected = available.get(payload.model_profile_id)
    if selected is None:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.profile_unavailable")
    preference = db.scalar(
        select(ModelUserPluginPreference).where(
            ModelUserPluginPreference.user_id == user.id,
            ModelUserPluginPreference.plugin_id == plugin_id,
        )
    )
    if preference is None:
        preference = ModelUserPluginPreference(user_id=user.id, plugin_id=plugin_id, model_profile_id=selected.id)
        db.add(preference)
    else:
        preference.model_profile_id = selected.id
    preference.updated_at = utcnow()
    db.commit()
    return selected.model_copy(update={"is_default": True})


def grant_external_data_consent(
    db: Session,
    user: User,
    plugin_id: str,
    model_profile_id: int,
) -> AvailableModelProfileRead:
    selected = next(
        (item for item in list_available_model_profiles(db, user, plugin_id) if item.id == model_profile_id),
        None,
    )
    if selected is None:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.profile_unavailable")
    if not selected.consent_required:
        return selected.model_copy(update={"consented": True})

    profile = db.scalar(
        select(ModelProfile)
        .options(selectinload(ModelProfile.connection))
        .where(ModelProfile.id == model_profile_id)
    )
    assert profile is not None
    consent = db.scalar(
        select(ExternalDataConsent).where(
            ExternalDataConsent.user_id == user.id,
            ExternalDataConsent.plugin_id == plugin_id,
            ExternalDataConsent.model_profile_id == model_profile_id,
        )
    )
    if consent is None:
        consent = ExternalDataConsent(
            user_id=user.id,
            plugin_id=plugin_id,
            model_profile_id=model_profile_id,
            connection_revision=profile.connection.revision,
            profile_revision=profile.revision,
            consented_at=utcnow(),
        )
        db.add(consent)
    else:
        consent.connection_revision = profile.connection.revision
        consent.profile_revision = profile.revision
        consent.consented_at = utcnow()
    db.commit()
    return selected.model_copy(update={"consented": True})


def assert_external_data_consent(
    db: Session,
    user: User,
    plugin_id: str,
    model_profile_id: int,
) -> None:
    selected = next(
        (item for item in list_available_model_profiles(db, user, plugin_id) if item.id == model_profile_id),
        None,
    )
    if selected is None:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.profile_unavailable")
    if selected.consent_required and not selected.consented:
        raise_app_error(status.HTTP_409_CONFLICT, "error.model.external_data_consent_required")


def get_managed_connection(
    db: Session,
    actor: User,
    connection_id: int,
    *,
    shared: bool,
) -> ModelProviderConnection:
    record = db.scalar(
        _connection_query(db).where(
            ModelProviderConnection.id == connection_id,
            ModelProviderConnection.deleted_at.is_(None),
        )
    )
    expected_owner = None if shared else actor.id
    if record is None or record.owner_user_id != expected_owner:
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.model.connection_not_found")
    if shared and actor.permission_group != PermissionGroup.SUPERADMIN:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.auth.superadmin_required")
    return record


def get_managed_profile(db: Session, actor: User, profile_id: int, *, shared: bool) -> ModelProfile:
    profile = db.scalar(
        select(ModelProfile)
        .options(selectinload(ModelProfile.connection), selectinload(ModelProfile.grants))
        .where(ModelProfile.id == profile_id, ModelProfile.deleted_at.is_(None))
    )
    expected_owner = None if shared else actor.id
    if profile is None or profile.connection.owner_user_id != expected_owner:
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.model.profile_not_found")
    if shared and actor.permission_group != PermissionGroup.SUPERADMIN:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.auth.superadmin_required")
    return profile


def serialize_provider_connection(record: ModelProviderConnection) -> ModelProviderConnectionRead:
    return ModelProviderConnectionRead(
        id=record.id,
        owner_user_id=record.owner_user_id,
        name=record.name,
        adapter_type=record.adapter_type,
        base_url=record.base_url,
        has_api_key=bool(record.api_key_encrypted or record.api_key_env_var),
        api_key_env_var=record.api_key_env_var,
        custom_header_names=sorted(decrypt_json(record.custom_headers_encrypted)),
        models_path=record.models_path,
        chat_completions_path=record.chat_completions_path,
        allow_private_network=record.allow_private_network,
        allow_insecure_http=record.allow_insecure_http,
        verify_tls=record.verify_tls,
        is_enabled=record.is_enabled,
        revision=record.revision,
        is_shared=record.is_shared,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def serialize_model_profile(profile: ModelProfile) -> ModelProfileRead:
    return ModelProfileRead(
        id=profile.id,
        connection_id=profile.connection_id,
        name=profile.name,
        model_id=profile.model_id,
        capability_overrides=dict(profile.capability_overrides or {}),
        fetched_capabilities=dict(profile.fetched_capabilities or {}),
        effective_capabilities=_effective_capabilities(profile),
        default_parameters=dict(profile.default_parameters or {}),
        extra_body=dict(profile.extra_body or {}),
        input_price_per_million=profile.input_price_per_million,
        cached_input_price_per_million=profile.cached_input_price_per_million,
        output_price_per_million=profile.output_price_per_million,
        max_concurrency=profile.max_concurrency,
        requests_per_minute=profile.requests_per_minute,
        queue_timeout_seconds=profile.queue_timeout_seconds,
        connect_timeout_seconds=profile.connect_timeout_seconds,
        read_timeout_seconds=profile.read_timeout_seconds,
        connect_retries=profile.connect_retries,
        http_retries=profile.http_retries,
        read_timeout_retries=profile.read_timeout_retries,
        daily_operation_limit=profile.daily_operation_limit,
        daily_request_limit=profile.daily_request_limit,
        daily_token_limit=profile.daily_token_limit,
        daily_cost_limit=profile.daily_cost_limit,
        privacy_notice_enabled=profile.privacy_notice_enabled,
        privacy_notice=profile.privacy_notice,
        is_enabled=profile.is_enabled,
        revision=profile.revision,
        created_at=profile.created_at,
        updated_at=profile.updated_at,
    )


def serialize_model_grant(grant: ModelPluginGrant) -> ModelPluginGrantRead:
    allowed = [item.user_id for item in grant.user_rules if item.effect == ModelGrantEffect.ALLOW]
    denied = [item.user_id for item in grant.user_rules if item.effect == ModelGrantEffect.DENY]
    return ModelPluginGrantRead(
        id=grant.id,
        model_profile_id=grant.model_profile_id,
        plugin_id=grant.plugin_id,
        permission_groups=[PermissionGroup(item) for item in grant.permission_groups or []],
        allowed_user_ids=sorted(allowed),
        denied_user_ids=sorted(denied),
        is_default=grant.is_default,
        daily_operation_limit=grant.daily_operation_limit,
        daily_request_limit=grant.daily_request_limit,
        daily_token_limit=grant.daily_token_limit,
        daily_cost_limit=grant.daily_cost_limit,
        per_user_daily_operation_limit=grant.per_user_daily_operation_limit,
        per_user_daily_request_limit=grant.per_user_daily_request_limit,
        per_user_daily_token_limit=grant.per_user_daily_token_limit,
        per_user_daily_cost_limit=grant.per_user_daily_cost_limit,
        created_at=grant.created_at,
        updated_at=grant.updated_at,
    )


def _connection_query(db: Session):
    del db
    return select(ModelProviderConnection).options(selectinload(ModelProviderConnection.profiles))


def _reload_connection(db: Session, connection_id: int) -> ModelProviderConnection:
    record = db.scalar(_connection_query(db).where(ModelProviderConnection.id == connection_id))
    assert record is not None
    return record


def _serialize_bundle(record: ModelProviderConnection) -> ModelProviderBundleRead:
    profiles = [profile for profile in record.profiles if profile.deleted_at is None]
    return ModelProviderBundleRead(
        connection=serialize_provider_connection(record),
        profiles=[serialize_model_profile(profile) for profile in sorted(profiles, key=lambda item: item.name)],
    )


def _validate_connection_policy(payload: ModelProviderConnectionCreate, *, shared: bool) -> None:
    if not shared and (payload.api_key_env_var or payload.allow_private_network or payload.allow_insecure_http):
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.model.personal_network_policy")
    try:
        _normalized_base_url(payload)
    except NetworkTargetError as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.model.invalid_base_url", reason=str(exc))


def _normalized_base_url(payload: ModelProviderConnectionCreate) -> str:
    return validate_base_url(
        payload.base_url,
        allow_private_network=payload.allow_private_network,
        allow_insecure_http=payload.allow_insecure_http,
    )


def _effective_capabilities(profile: ModelProfile) -> dict[str, str]:
    effective = dict(profile.fetched_capabilities or {})
    effective.update(profile.capability_overrides or {})
    return effective


def _grant_allows_user(grant: ModelPluginGrant, user: User, owner_user_id: int | None) -> bool:
    user_rule = next((item for item in grant.user_rules if item.user_id == user.id), None)
    if user_rule and user_rule.effect == ModelGrantEffect.DENY:
        return False
    if owner_user_id is not None:
        return owner_user_id == user.id and bool(user_rule and user_rule.effect == ModelGrantEffect.ALLOW)
    if user_rule and user_rule.effect == ModelGrantEffect.ALLOW:
        return True
    return user.permission_group.value in (grant.permission_groups or [])


def _validate_users(db: Session, user_ids: list[int]) -> None:
    unique_ids = set(user_ids)
    if not unique_ids:
        return
    found = set(db.scalars(select(User.id).where(User.id.in_(unique_ids))).all())
    if found != unique_ids:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.model.user_not_found")


def _replace_grant_user_rules(
    grant: ModelPluginGrant,
    allowed_user_ids: list[int],
    denied_user_ids: list[int],
) -> None:
    desired = {
        **{user_id: ModelGrantEffect.ALLOW for user_id in allowed_user_ids},
        **{user_id: ModelGrantEffect.DENY for user_id in denied_user_ids},
    }
    existing = {rule.user_id: rule for rule in grant.user_rules}

    for user_id, rule in list(existing.items()):
        effect = desired.pop(user_id, None)
        if effect is None:
            grant.user_rules.remove(rule)
        else:
            rule.effect = effect

    for user_id, effect in desired.items():
        grant.user_rules.append(ModelPluginGrantUser(user_id=user_id, effect=effect))


def _clear_other_defaults(db: Session, current: ModelPluginGrant, *, owner_user_id: int | None) -> None:
    grants = db.scalars(
        select(ModelPluginGrant)
        .join(ModelProfile, ModelPluginGrant.model_profile_id == ModelProfile.id)
        .join(ModelProviderConnection, ModelProfile.connection_id == ModelProviderConnection.id)
        .where(
            ModelPluginGrant.plugin_id == current.plugin_id,
            ModelPluginGrant.id != current.id,
            ModelProviderConnection.owner_user_id == owner_user_id
            if owner_user_id is not None
            else ModelProviderConnection.owner_user_id.is_(None),
        )
    ).all()
    for grant in grants:
        grant.is_default = False


def _invalidate_consents(db: Session, *, connection_id: int | None = None, profile_id: int | None = None) -> None:
    statement = delete(ExternalDataConsent)
    if profile_id is not None:
        statement = statement.where(ExternalDataConsent.model_profile_id == profile_id)
    elif connection_id is not None:
        profile_ids = select(ModelProfile.id).where(ModelProfile.connection_id == connection_id)
        statement = statement.where(ExternalDataConsent.model_profile_id.in_(profile_ids))
    db.execute(statement)
