/**
 * Creates a Gopeed MessageError (shown directly to the user in UI) when available,
 * falling back to standard Error in unit tests or non-Gopeed environments.
 */
export function createMessageError(message) {
  if (typeof MessageError === 'function') {
    return new MessageError(message);
  }
  return new Error(message);
}

/**
 * Maps Dailymotion metadata error payloads and live/protection flags to clear user-facing messages.
 * Returns null if the video metadata represents an available VOD stream.
 */
export function mapDailymotionError(meta, videoId = '') {
  if (!meta || typeof meta !== 'object') {
    return 'Dailymotion returned an empty metadata response.';
  }

  if (meta.error) {
    const err = meta.error;
    const code = String(err.code || '').toUpperCase();
    const type = String(err.type || '').toLowerCase();
    const reason = String((err.error_data && err.error_data.reason) || '').toLowerCase();
    const title = String(err.title || err.raw_message || err.message || '').trim();
    const combined = `${code} ${type} ${reason} ${title}`;

    if (code === 'DM007' || reason === 'geoblocked' || /geo.?block|not available in your country|country/i.test(combined)) {
      return 'This Dailymotion video is geo-blocked in your region.';
    }
    if (meta.is_password_protected || code === 'DM008' || reason === 'password_protected' || /password/i.test(combined)) {
      return 'This Dailymotion video is password-protected.';
    }
    if (reason === 'explicit' || reason === 'age_restricted' || /age.?restrict|explicit|family.?filter/i.test(combined)) {
      return 'This Dailymotion video is age-restricted. Add a logged-in Dailymotion Cookie in extension settings.';
    }
    if (reason === 'private' || code === 'DM005' || type === 'access_forbidden' || /private/i.test(combined)) {
      return 'This Dailymotion video is private. Use the full private share link (with its secret key) or set your Cookie in extension settings.';
    }
    if (code === '404' || code === 'DM001' || code === 'DM002' || type === 'not_found' || reason === 'object_not_found') {
      return 'This Dailymotion video has been deleted or does not exist.';
    }

    return `Dailymotion error: ${title || `Unable to load video${videoId ? ` (${videoId})` : ''}`}`;
  }

  if (meta.is_password_protected) {
    return 'This Dailymotion video is password-protected.';
  }

  if (meta.mode === 'live' || meta.media_type === 'live' || meta.onair === true) {
    return 'Live streams are not supported (VOD videos only).';
  }

  return null;
}

/**
 * Formats an HTTP failure status into a clear user-facing error message.
 */
export function formatHttpError(status, context = 'Dailymotion request') {
  if (status === 404) {
    return `${context} failed: resource not found (HTTP 404).`;
  }
  if (status === 403 || status === 401) {
    return `${context} denied (HTTP ${status}). Try setting a valid Cookie in extension settings.`;
  }
  if (status === 429) {
    return `${context} rate-limited by Dailymotion (HTTP 429). Please try again shortly.`;
  }
  return `${context} failed (HTTP ${status}).`;
}
