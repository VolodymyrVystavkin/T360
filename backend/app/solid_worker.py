"""Isolate kernel operations and STEP parsing from the web process."""
import base64
import json
import os
import sys


def main():
    # The kernel can write progress messages to stdout during STEP exchange.
    with os.fdopen(os.dup(1), 'w') as output:
        os.dup2(2, 1)
        if sys.platform == 'linux':
            import resource

            resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
            resource.setrlimit(resource.RLIMIT_AS, (3*1024**3, 3*1024**3))
        from app.measurements import GeometryError
        from app.solid_kernel import FeatureReplayError, build_preview, step_export, step_import
        from app.solid_models import solid_request

        data = json.load(sys.stdin)
        try:
            operation = data['operation']
            if operation == 'import':
                result = step_import(base64.b64decode(data['step'])).model_dump()
            else:
                model = solid_request.validate_python(data['model'])
                result = (base64.b64encode(step_export(model)).decode('ascii') if operation == 'export'
                          else build_preview(model).model_dump())
            json.dump({'result': result}, output, allow_nan=False)
        except GeometryError as error:
            detail = {'code': error.code, 'message': str(error)}
            if isinstance(error, FeatureReplayError):
                detail.update(feature_id=error.feature_id, sketch_id=error.sketch_id)
            json.dump({'error': detail}, output)
        except (ArithmeticError, RuntimeError, ValueError, TypeError) as error:
            print(type(error).__name__, file=sys.stderr)
            json.dump({'error': {'code': 'kernel_rejected_geometry',
                                  'message': 'The CAD kernel rejected the selected geometry or operation.'}}, output)


if __name__ == '__main__':
    main()
