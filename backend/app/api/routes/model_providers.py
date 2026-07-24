from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.core.messages import build_message
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.model_provider import (
    AvailableModelProfileRead,
    ExternalDataConsentCreate,
    ModelCatalogRead,
    ModelPluginGrantRead,
    ModelPluginGrantUpdate,
    ModelPreferenceUpdate,
    ModelProfileCreate,
    ModelProfileEnabledUpdate,
    ModelProfileRead,
    ModelProfileUpdate,
    ModelProviderBundleRead,
    ModelProviderConnectionCreate,
    ModelProviderConnectionUpdate,
    ModelTestRequest,
    ModelTestResultRead,
)
from backend.app.services.model_provider_service import (
    create_model_profile,
    create_provider_connection,
    delete_model_grant,
    grant_external_data_consent,
    list_available_model_profiles,
    list_model_grants,
    list_personal_provider_bundles,
    soft_delete_model_profile,
    soft_delete_provider_connection,
    update_model_preference,
    update_model_profile,
    update_model_profile_enabled,
    update_provider_connection,
    upsert_model_grant,
)
from backend.app.services.model_testing_service import fetch_models_for_connection, run_profile_test


router = APIRouter()


@router.get("", response_model=list[ModelProviderBundleRead])
def get_personal_model_providers(db: DBSession, current_user: CurrentUser) -> list[ModelProviderBundleRead]:
    return list_personal_provider_bundles(db, current_user)


@router.post("", response_model=ModelProviderBundleRead, status_code=201)
def post_personal_model_provider(
    payload: ModelProviderConnectionCreate,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelProviderBundleRead:
    return create_provider_connection(db, current_user, payload, shared=False)


@router.put("/{connection_id}", response_model=ModelProviderBundleRead)
def put_personal_model_provider(
    connection_id: int,
    payload: ModelProviderConnectionUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelProviderBundleRead:
    return update_provider_connection(db, current_user, connection_id, payload, shared=False)


@router.delete("/{connection_id}", response_model=MessageResponse)
def delete_personal_model_provider(
    connection_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> MessageResponse:
    soft_delete_provider_connection(db, current_user, connection_id, shared=False)
    return MessageResponse(message=build_message("message.model.connection_deleted"))


@router.post("/{connection_id}/models", response_model=ModelCatalogRead)
async def post_fetch_personal_models(
    connection_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelCatalogRead:
    return await fetch_models_for_connection(db, current_user, connection_id, shared=False)


@router.post("/{connection_id}/profiles", response_model=ModelProfileRead, status_code=201)
def post_personal_model_profile(
    connection_id: int,
    payload: ModelProfileCreate,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelProfileRead:
    return create_model_profile(db, current_user, connection_id, payload, shared=False)


@router.put("/profiles/{profile_id}", response_model=ModelProfileRead)
def put_personal_model_profile(
    profile_id: int,
    payload: ModelProfileUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelProfileRead:
    return update_model_profile(db, current_user, profile_id, payload, shared=False)


@router.patch("/profiles/{profile_id}/enabled", response_model=ModelProfileRead)
def patch_personal_model_profile_enabled(
    profile_id: int,
    payload: ModelProfileEnabledUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelProfileRead:
    return update_model_profile_enabled(
        db,
        current_user,
        profile_id,
        payload.is_enabled,
        shared=False,
    )


@router.delete("/profiles/{profile_id}", response_model=MessageResponse)
def delete_personal_model_profile(
    profile_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> MessageResponse:
    soft_delete_model_profile(db, current_user, profile_id, shared=False)
    return MessageResponse(message=build_message("message.model.profile_deleted"))


@router.get("/profiles/{profile_id}/grants", response_model=list[ModelPluginGrantRead])
def get_personal_model_grants(
    profile_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> list[ModelPluginGrantRead]:
    return list_model_grants(db, current_user, profile_id, shared=False)


@router.put("/profiles/{profile_id}/grants", response_model=ModelPluginGrantRead)
def put_personal_model_grant(
    profile_id: int,
    payload: ModelPluginGrantUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelPluginGrantRead:
    return upsert_model_grant(db, current_user, profile_id, payload, shared=False)


@router.delete("/profiles/{profile_id}/grants/{plugin_id}", response_model=MessageResponse)
def delete_personal_model_grant(
    profile_id: int,
    plugin_id: str,
    db: DBSession,
    current_user: CurrentUser,
) -> MessageResponse:
    delete_model_grant(db, current_user, profile_id, plugin_id, shared=False)
    return MessageResponse(message=build_message("message.model.grant_deleted"))


@router.post("/profiles/{profile_id}/test", response_model=ModelTestResultRead)
async def post_test_personal_model_profile(
    profile_id: int,
    payload: ModelTestRequest,
    db: DBSession,
    current_user: CurrentUser,
) -> ModelTestResultRead:
    return await run_profile_test(db, current_user, profile_id, payload.kind, shared=False)


@router.get("/available/{plugin_id}", response_model=list[AvailableModelProfileRead])
def get_available_models(
    plugin_id: str,
    db: DBSession,
    current_user: CurrentUser,
) -> list[AvailableModelProfileRead]:
    return list_available_model_profiles(db, current_user, plugin_id)


@router.post("/available/{plugin_id}/consent", response_model=AvailableModelProfileRead)
def post_external_data_consent(
    plugin_id: str,
    payload: ExternalDataConsentCreate,
    db: DBSession,
    current_user: CurrentUser,
) -> AvailableModelProfileRead:
    return grant_external_data_consent(db, current_user, plugin_id, payload.model_profile_id)


@router.put("/preferences/{plugin_id}", response_model=AvailableModelProfileRead)
def put_model_preference(
    plugin_id: str,
    payload: ModelPreferenceUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> AvailableModelProfileRead:
    return update_model_preference(db, current_user, plugin_id, payload)
