import { apiClient } from './client';

export const complaintsApi = {
  create: (payload) => apiClient.post('/complaints', payload),
  list: (params = {}) => {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.type) query.set('type', params.type);
    const qs = query.toString();
    return apiClient.get(`/complaints${qs ? `?${qs}` : ''}`);
  },
  respond: (id, response) => apiClient.patch(`/complaints/${id}/respond`, { response }),
};
