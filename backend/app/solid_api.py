"""Versioned B-rep modeling and STEP exchange endpoints."""
import base64
import json
import os
import subprocess
import sys
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from app.solid_models import MAX_PART_BYTES, ModelResult, PartModelRequest, PartModelResult, SolidModelRequest

router = APIRouter(prefix='/api/v1/solids', tags=['Solid modeling'])
MAX_STEP_BYTES = 5*1024*1024


def _worker(operation, **payload):
    try:
        process = subprocess.run(
            [sys.executable, '-m', 'app.solid_worker'],
            cwd=Path(__file__).resolve().parent.parent,
            env={**os.environ, 'OPENBLAS_NUM_THREADS': '1', 'OMP_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1'},
            input=json.dumps({'operation': operation, **payload}), capture_output=True, text=True, timeout=30,
        )
        process.check_returncode()
        wire = json.loads(process.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, detail={'code': 'cad_worker_failed',
                                        'message': 'The CAD worker could not process this model within its limits.'}) from exc
    if 'error' in wire:
        raise HTTPException(422, detail=wire['error'])
    return wire['result']


def _model_payload(request: SolidModelRequest):
    if isinstance(request, PartModelRequest) and len(request.model_dump_json().encode()) > MAX_PART_BYTES:
        raise HTTPException(413, detail={'code': 'part_size_limit', 'message': 'Part requests must be under 5 MiB.'})
    return request.model_dump()


@router.post('/model', response_model=PartModelResult | ModelResult)
def model(request: SolidModelRequest):
    return _worker('build', model=_model_payload(request))


@router.post('/export-step')
def export_model(request: SolidModelRequest):
    data = base64.b64decode(_worker('export', model=_model_payload(request)))
    return Response(data, media_type='model/step',
                    headers={'Content-Disposition': 'attachment; filename="t360-model.step"'})


@router.post('/import-step', response_model=ModelResult)
async def import_model(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_STEP_BYTES:
            raise HTTPException(413, detail={'code': 'step_size_limit', 'message': 'Maximum STEP upload size is 5 MB.'})
    if not data.lstrip().startswith(b'ISO-10303-21;'):
        raise HTTPException(422, detail={'code': 'invalid_step_header', 'message': 'Upload an ISO 10303-21 STEP file.'})
    return await run_in_threadpool(_worker, 'import', step=base64.b64encode(data).decode('ascii'))
