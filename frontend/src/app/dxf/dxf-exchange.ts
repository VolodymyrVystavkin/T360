import { xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';
import type { Sketch } from './model';

export const localDxfExport = 'Local DXF exported. Use native JSON to retain the work plane, driving constraints and GD&T.';

export function dxfImportName(file: File): string {
  return file.name.replace(/\.dxf$/i, '').trim().slice(0, 120) || 'Imported sketch';
}

export function placeLocalDxf(sketch: Sketch, plane: WorkPlane, partUnits?: Sketch['units']): Sketch {
  if (sketch.plane !== xyWorkPlane) throw new Error('The DXF service must return planar XY drawing geometry.');
  if (!sketch.entities.length) {
    throw new Error(sketch.warnings.slice(0, 4).join(' ') || 'This DXF contains no supported editable geometry.');
  }
  if (partUnits && sketch.units !== partUnits) {
    throw new Error(sketch.units
      ? `The DXF uses ${sketch.units}. Choose a DXF in the part’s ${partUnits} units.`
      : `The DXF has unspecified units. Set its drawing units to ${partUnits} before importing into this part.`);
  }
  return { ...sketch, plane, edit_state: 'editing' };
}

export function dxfImportMessage(sketch: Sketch): string {
  return sketch.units
    ? 'DXF imported in sketch-local coordinates. Review the interchange warnings.'
    : 'DXF imported with unspecified units. Choose drawing units before modeling or exporting.';
}
