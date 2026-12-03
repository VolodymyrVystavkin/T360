import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GeometryPanel } from './geometry-panel';
import { Measurement } from './geometry-api';
import { emptySketch, newEntity } from './model';

describe('Sketch geometry panel', () => {
  it('requires explicit boundary context and emits the server measurement with its witness', async () => {
    TestBed.configureTestingModule({
      imports: [GeometryPanel],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(GeometryPanel);
    const http = TestBed.inject(HttpTestingController);
    const sketch = emptySketch();
    const profile = {
      ...newEntity('polyline', [
        [0, 0],
        [120, 0],
        [120, 80],
        [0, 80],
      ]),
      closed: true,
    };
    const circle = newEntity('circle', [[50, 40]], 20);
    sketch.entities = [profile, circle];
    fixture.componentRef.setInput('sketch', sketch);
    fixture.componentRef.setInput('version', 1);
    fixture.componentRef.setInput('snapshot', () => sketch);
    fixture.componentRef.setInput('selected', [circle.id]);
    fixture.detectChanges();
    const button = (name: string) =>
      [...fixture.nativeElement.querySelectorAll('button')].find(
        (element: HTMLButtonElement) => element.textContent?.trim() === name,
      ) as HTMLButtonElement;
    button('Recognize features').click();
    http.expectOne('/api/v1/geometry/inspect').flush({
      features: [
        {
          id: profile.id,
          kind: 'plate_boundary',
          entity_ids: [profile.id],
          layer: 'Geometry',
          axis_aligned: true,
        },
      ],
      warnings: [],
    });
    fixture.componentInstance.side = 'left';
    fixture.detectChanges();
    let report: Measurement | undefined;
    fixture.componentInstance.measured.subscribe((measurement) => (report = measurement));
    button('Measure selection').click();
    const request = http.expectOne('/api/v1/geometry/measure');
    expect(request.request.body.recipe).toEqual({
      kind: 'boundary_clearance',
      entity_ids: [circle.id],
      boundary_id: profile.id,
      side: 'left',
    });
    request.flush({
      value: 30,
      path: [
        [30, 40],
        [0, 40],
      ],
      entity_ids: [circle.id, profile.id],
    });
    expect(report?.value).toBe(30);
    expect(report?.path).toEqual([
      [30, 40],
      [0, 40],
    ]);
    http.verify();
  });
});
