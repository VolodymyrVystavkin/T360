"""FastAPI composition for account entry points and authenticated workspaces."""
import logging
import os
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError, SQLAlchemyError

from app.accounts.api import auth, users
from app.accounts.oidc import router as oidc_router
from app.accounts.projects import router as projects_router
from app.accounts.security import authenticated, require_csrf
from app.accounts.settings import get_settings
from app.cad_analysis import router as cad_analysis_router
from app.dxf.api import router as drawings_router
from app.gdt_api import router as gdt_router
from app.geometry_api import constraints_router, router as geometry_router
from app.solid_api import router as solids_router
from app.tolerance import AnalysisRequest, AnalysisResult, analyze


@asynccontextmanager
async def lifespan(app):
    get_settings()
    yield


app = FastAPI(title='Engineering AI', version='1.0.0', lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=os.getenv('CORS_ORIGINS', 'http://localhost:4200').split(','),
                   allow_methods=['GET', 'POST'], allow_headers=['Content-Type'])
app.include_router(auth)
app.include_router(users, dependencies=[Depends(authenticated)])
app.include_router(oidc_router)
app.include_router(projects_router, dependencies=[Depends(authenticated)])
engineering = APIRouter(dependencies=[Depends(authenticated), Depends(require_csrf)])


def account_api(path):
    return path.startswith(('/api/auth/', '/api/users/', '/api/v1/projects'))


@app.middleware('http')
async def protect_api_responses(request: Request, call_next):
    path = request.url.path
    if not path.startswith('/api/'):
        return await call_next(request)
    length = request.headers.get('content-length', '')
    limit = 8 * 1024 * 1024 if path.startswith('/api/v1/projects') else 16 * 1024
    if account_api(path) and length.isdecimal() and (len(length) > 10 or int(length) > limit):
        response = JSONResponse({'detail': {'code': 'request_too_large', 'message': 'Request is too large.'}}, 413)
    else:
        response = await call_next(request)
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Referrer-Policy'] = 'no-referrer'
    return response


@app.exception_handler(RequestValidationError)
async def validation(request: Request, exc: RequestValidationError):
    if not account_api(request.url.path):
        return await request_validation_exception_handler(request, exc)
    fields = [{'field': [str(part) for part in item['loc'][1:]], 'code': item['type']} for item in exc.errors()]
    return JSONResponse({'detail': {'code': 'invalid_input', 'message': 'Check the highlighted input and try again.',
                                     'fields': fields}}, 422)


@app.exception_handler(SQLAlchemyError)
async def storage_error(_request: Request, exc: SQLAlchemyError):
    if isinstance(exc, DataError):
        return JSONResponse({'detail': {'code': 'invalid_input', 'message': 'Check the supplied values.'}}, 422)
    logging.getLogger(__name__).error('Account database operation failed (%s).', type(exc).__name__)
    return JSONResponse({'detail': {'code': 'storage_unavailable', 'message': 'Account storage is temporarily unavailable.'}}, 503)


@app.get('/api/health')
def health():
    return {'status': 'ok'}


@engineering.post('/api/tolerance/analyze', response_model=AnalysisResult)
def tolerance_analysis(request: AnalysisRequest):
    return analyze(request)


for router in (drawings_router, cad_analysis_router, geometry_router, constraints_router, solids_router, gdt_router):
    engineering.include_router(router)
app.include_router(engineering)
