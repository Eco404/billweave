from backend.app.schemas.common import APIModel


class SetupStatusResponse(APIModel):
    initialized: bool


class SetupInitializeRequest(APIModel):
    username: str
    email: str | None = None
    password: str
