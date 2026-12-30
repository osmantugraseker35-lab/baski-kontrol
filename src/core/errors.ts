export type LoadErrorCode = 'unsupported' | 'stl-broken' | '3mf-zip' | '3mf-broken' | '3mf-unit' | '3mf-empty';

/** Kullanıcıya gösterilecek metin messages.ts içindeki LOAD_ERROR'dadır. */
export class LoadError extends Error {
  constructor(readonly code: LoadErrorCode) {
    super(code);
    this.name = 'LoadError';
  }
}
