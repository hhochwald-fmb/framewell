export class HttpError extends Error { constructor(status, msg, fields) { super(msg); this.status = status; this.fields = fields; } }
