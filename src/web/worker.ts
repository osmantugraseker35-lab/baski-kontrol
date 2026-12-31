import { analyze, dropToBed } from '../core/analyze.js';
import { footprint } from '../core/checks/fit.js';
import { LoadError } from '../core/errors.js';
import { loadParts } from '../core/load.js';
import { rotate, suggestOrientation } from '../core/orient.js';
import type { Part } from '../core/types.js';
import type { Request, Response } from './protocol.js';

let parts: Part[] = [];

self.onmessage = ({ data: request }: MessageEvent<Request>) => {
  let response: Response;
  try {
    if (request.kind === 'close') {
      parts = [];
      return;
    }
    if (request.kind === 'summary') {
      const summary = loadParts(request.name, request.data).map((part) => {
        const triangles = dropToBed(part.triangles);
        const report = analyze({ name: part.name, triangles }, request.settings);
        return {
          name: report.name,
          findings: report.findings.map(({ id, level, values }) => ({ id, level, values })),
          height: report.size.z,
          footprint: footprint(triangles),
        };
      });
      self.postMessage({ id: request.id, ok: true, summary } satisfies Response);
      return;
    }
    if (request.kind === 'open') {
      parts = loadParts(request.name, request.data).map((part) => ({
        name: part.name,
        triangles: dropToBed(part.triangles),
      }));
    }
    if (request.kind === 'rotate') {
      const part = parts[request.part];
      parts[request.part] = { ...part, triangles: dropToBed(rotate(part.triangles, request.x, request.y)) };
    }
    if (request.kind === 'scale') {
      const part = parts[request.part];
      parts[request.part] = { ...part, triangles: dropToBed(part.triangles.map((value) => value * request.factor)) };
    }
    response =
      request.kind === 'orient'
        ? { id: request.id, ok: true, suggestion: suggestOrientation(parts[request.part].triangles, request.settings) }
        : {
            id: request.id,
            ok: true,
            parts: parts.map((part) => ({ report: analyze(part, request.settings), triangles: part.triangles })),
          };
  } catch (error) {
    if (!(error instanceof LoadError)) console.error(error);
    response = { id: request.id, ok: false, code: error instanceof LoadError ? error.code : 'crash' };
  }
  self.postMessage(response);
};
