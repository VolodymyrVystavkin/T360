import { TestBed } from '@angular/core/testing';
import Konva from 'konva';
import { vi } from 'vitest';
import { CadDocumentStore } from '../cad-document/store';
import type { DxfEditor } from './editor';
import type { Sketch } from './model';

export function seedSketch(editor: DxfEditor, edit: (sketch: Sketch) => void) {
  const documents = TestBed.inject(CadDocumentStore);
  documents.editSketch(edit, documents.snapshot(), { name: editor.name, sketch: editor.sketch });
}

export function mockSketchRendering() {
  const context = new Proxy({ imageSmoothingEnabled: true }, {
    get(target, key) {
      if (key === 'measureText') return (text: string) => ({ width: text.length * 7 });
      return Reflect.get(target, key) ?? (() => {});
    },
  });
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const farbling = vi.spyOn(Konva.Util, 'isCanvasFarblingActive').mockReturnValue(false);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  return () => {
    getContext.mockRestore();
    farbling.mockRestore();
    vi.unstubAllGlobals();
  };
}
