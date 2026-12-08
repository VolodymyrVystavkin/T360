import json
import math
import subprocess
import sys
from pathlib import Path
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

router = APIRouter(prefix='/api/v1/drawings')
MAX_BYTES = 5 * 1024 * 1024
from .models import Sketch


def worker(payload):
    try:
        process = subprocess.run([sys.executable, '-m', 'app.dxf.service'],
                                 cwd=Path(__file__).resolve().parents[2],
                                 input=json.dumps(payload), capture_output=True, text=True, timeout=15)
        response = json.loads(process.stdout)
        if 'error' in response:
            raise ValueError(response['error'])
        return response['result']
    except (ValueError, subprocess.SubprocessError, KeyError) as exc:
        raise HTTPException(422, 'DXF could not be processed within supported limits.') from exc


@router.post('/import-dxf', response_model=Sketch)
async def import_dxf(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_BYTES:
            raise HTTPException(413, 'Maximum DXF upload size is 5 MB.')
    if not data or data.startswith(b'AutoCAD Binary DXF'):
        raise HTTPException(422, 'Upload an ASCII DXF file.')
    text = data.decode('utf-8-sig', errors='replace')
    from starlette.concurrency import run_in_threadpool
    result = await run_in_threadpool(worker, {'operation': 'import', 'text': text})
    # Validate imported geometry with the same rules used for export.
    try:
        result = Sketch.model_validate(result)
    except ValueError as exc:
        raise HTTPException(422, 'Imported geometry exceeds supported limits.') from exc
    return result


@router.post('/validate-native', response_model=Sketch)
def validate_native(sketch: Sketch):
    return sketch


@router.post('/export-dxf')
def export_dxf(sketch: Sketch):
    """Write exact sketch-local coordinates into a planar DXF drawing."""
    if not sketch.units:
        raise HTTPException(422, 'Assign drawing units before export.')
    if any(a.status != 'valid' for a in sketch.annotations):
        raise HTTPException(422, 'Resolve or delete invalid and orphan annotations before export.')
    for entity in sketch.entities:
        if entity.type == 'line' and math.dist(*entity.points) <= 1e-8:
            raise HTTPException(422, 'Line endpoints must be distinct before export.')
        if entity.type == 'arc' and abs((entity.end_angle - entity.start_angle) % 360) <= 1e-8:
            raise HTTPException(422, 'Arc sweep must be nonzero and smaller than a full circle before export.')
        if entity.type == 'polyline':
            points = entity.points
            if any(math.dist(a, b) <= 1e-8 for a, b in zip(points, points[1:])) or (
                entity.closed and (len(set(points)) < 3 or math.dist(points[0], points[-1]) <= 1e-8)
            ):
                raise HTTPException(422, 'Polyline needs distinct vertices and nonzero segments before export.')
    result = worker({'operation': 'export', 'sketch': sketch.model_dump()})
    return Response(result, media_type='application/dxf', headers={'Content-Disposition': 'attachment; filename="drawing.dxf"'})
