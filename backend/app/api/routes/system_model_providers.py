from fastapi import APIRouter

from backend.app.api.deps import DBSession, SuperadminUser
from backend.app.core.messages import build_message
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.model_provider import (
    ModelCatalogRead,
    ModelPluginGrantRead,
    ModelPluginGrantUpdate,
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
    list_model_grants,
    list_shared_provider_bundles,
    soft_delete_model_profile,
    soft_delete_provider_connection,
    update_model_profile,
    update_model_profile_enabled,
    update_provider_connection,
    upsert_model_grant,
)
from backend.app.services.model_testing_service import fetch_models_for_connection, run_profile_test


router = APIRouter()


@router.get("", response_model=list[ModelProviderBundleRead])
def get_shared_model_providers(db: DBSession, current_user: SuperadminUser) -> list[ModelProviderBundleRead]:
    del current_user
    return list_shared_provider_bundles(db)


@router.post("", response_model=ModelProviderBundleRead, status_code=201)
def post_shared_model_provider(
    payload: ModelProviderConnectionCreate,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelProviderBundleRead:
    return create_provider_connection(db, current_user, payload, shared=True)


@router.put("/{connection_id}", response_model=ModelProviderBundleRead)
def put_shared_model_provider(
    connection_id: int,
    payload: ModelProviderConnectionUpdate,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelProviderBundleRead:
    return update_provider_connection(db, current_user, connection_id, payload, shared=True)


@router.delete("/{connection_id}", response_model=MessageResponse)
def delete_shared_model_provider(
    connection_id: int,
    db: DBSession,
    current_user: SuperadminUser,
) -> MessageResponse:
    soft_delete_provider_connection(db, current_user, connection_id, shared=True)
    return MessageResponse(message=build_message("message.model.connection_deleted"))


@router.post("/{connection_id}/models", response_model=ModelCatalogRead)
async def post_fetch_shared_models(
    connection_id: int,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelCatalogRead:
    return await fetch_models_for_connection(db, current_user, connection_id, shared=True)


@router.post("/{connection_id}/profiles", response_model=ModelProfileRead, status_code=201)
def post_shared_model_profile(
    connection_id: int,
    payload: ModelProfileCreate,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelProfileRead:
    return create_model_profile(db, current_user, connection_id, payload, shared=True)


@router.put("/profiles/{profile_id}", response_model=ModelProfileRead)
def put_shared_model_profile(
    profile_id: int,
    payload: ModelProfileUpdate,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelProfileRead:
    return update_model_profile(db, current_user, profile_id, payload, shared=True)


@router.patch("/profiles/{profile_id}/enabled", response_model=ModelProfileRead)
def patch_shared_model_profile_enabled(
    profile_id: int,
    payload: ModelProfileEnabledUpdate,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelProfileRead:
    return update_model_profile_enabled(
        db,
        current_user,
        profile_id,
        payload.is_enabled,
        shared=True,
    )


@router.delete("/profiles/{profile_id}", response_model=MessageResponse)
def delete_shared_model_profile(
    profile_id: int,
    db: DBSession,
    current_user: SuperadminUser,
) -> MessageResponse:
    soft_delete_model_profile(db, current_user, profile_id, shared=True)
    return MessageResponse(message=build_message("message.model.profile_deleted"))


@router.get("/profiles/{profile_id}/grants", response_model=list[ModelPluginGrantRead])
def get_shared_model_grants(
    profile_id: int,
    db: DBSession,
    current_user: SuperadminUser,
) -> list[ModelPluginGrantRead]:
    return list_model_grants(db, current_user, profile_id, shared=True)


@router.put("/profiles/{profile_id}/grants", response_model=ModelPluginGrantRead)
def put_shared_model_grant(
    profile_id: int,
    payload: ModelPluginGrantUpdate,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelPluginGrantRead:
    return upsert_model_grant(db, current_user, profile_id, payload, shared=True)


@router.delete("/profiles/{profile_id}/grants/{plugin_id}", response_model=MessageResponse)
def delete_shared_model_grant(
    profile_id: int,
    plugin_id: str,
    db: DBSession,
    current_user: SuperadminUser,
) -> MessageResponse:
    delete_model_grant(db, current_user, profile_id, plugin_id, shared=True)
    return MessageResponse(message=build_message("message.model.grant_deleted"))


@router.post("/profiles/{profile_id}/test", response_model=ModelTestResultRead)
async def post_test_shared_model_profile(
    profile_id: int,
    payload: ModelTestRequest,
    db: DBSession,
    current_user: SuperadminUser,
) -> ModelTestResultRead:
    return await run_profile_test(db, current_user, profile_id, payload.kind, shared=True)
