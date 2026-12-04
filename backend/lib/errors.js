/** Erreurs HTTP métier (sans dépendance à Next.js : utilisables par les scripts) */
export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
    this.expose = true;
  }
}

export const badRequest = (msg = 'Requête invalide.', details) => new HttpError(400, msg, details);
export const unauthorized = (msg = 'Authentification requise.') => new HttpError(401, msg);
export const forbidden = (msg = 'Accès refusé.') => new HttpError(403, msg);
export const notFound = (msg = 'Ressource introuvable.') => new HttpError(404, msg);
export const conflict = (msg = 'Conflit avec l’état actuel de la ressource.', details) => new HttpError(409, msg, details);
