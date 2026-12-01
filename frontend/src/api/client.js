import { getTokenCookie } from '../utils/cookies';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

export const SESSION_REJECTED = 'gymstark:session-rejected';

function notifySessionRejection(response, data, requestToken) {
  // Una respuesta atrasada no debe cerrar una sesión que se inició después.
  if (response.status === 401 && data?.code === 'AUTH_REQUIRED' && requestToken === getTokenCookie()) {
    window.dispatchEvent(new Event(SESSION_REJECTED));
  }
}

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const token = getTokenCookie();

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const config = {
    ...options,
    headers,
  };

  try {
    const response = await fetch(url, config);

    if (response.status === 204) {
      return null;
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      notifySessionRejection(response, data, token);
      throw new Error(data.error || data.message || `Error del servidor (${response.status})`);
    }

    return data;
  } catch (error) {
    throw new Error(error.message || 'Error de conexión con el servidor', { cause: error });
  }
}

export const apiClient = {
  get: (endpoint, options = {}) => request(endpoint, { method: 'GET', ...options }),
  post: (endpoint, body, options = {}) => request(endpoint, { method: 'POST', body: JSON.stringify(body), ...options }),
  put: (endpoint, body, options = {}) => request(endpoint, { method: 'PUT', body: JSON.stringify(body), ...options }),
  patch: (endpoint, body, options = {}) => request(endpoint, { method: 'PATCH', body: JSON.stringify(body), ...options }),
  delete: (endpoint, options = {}) => request(endpoint, { method: 'DELETE', ...options }),
  downloadBlob: async (endpoint, filename) => {
    const url = `${BASE_URL}${endpoint}`;
    const token = getTokenCookie();
    const res = await fetch(url, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      notifySessionRejection(res, err, token);
      throw new Error(err.error || 'Error al descargar el archivo');
    }
    const blob = await res.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || 'comprobante.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(blobUrl);
  },
};
