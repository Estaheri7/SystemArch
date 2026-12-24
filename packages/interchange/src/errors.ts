/** An input problem that is safe to show. Nothing has been written when it is thrown. */
export class InterchangeError extends Error {
  constructor(message: string, readonly code = "invalid_file") {
    super(message);
  }
}
