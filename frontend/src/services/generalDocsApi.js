import api from './api';

export const generalDocsApi = {
    // ---- PROJECT SUMMARY ----
    getSummaries: async (projectId) => {
        const response = await api.get(`/projects/${projectId}/summary`);
        return response.data;
    },
    addSummaries: async (projectId, items) => {
        const response = await api.post(`/projects/${projectId}/summary`, items);
        return response.data;
    },
    updateSummaries: async (projectId, items) => {
        const response = await api.put(`/projects/${projectId}/summary`, items);
        return response.data;
    },
    deleteSummaries: async (projectId, ids) => {
        // Axios delete body goes in 'data' config property
        const response = await api.delete(`/projects/${projectId}/summary`, { data: ids });
        return response.data;
    },

    // ---- PROJECT DIRECTORY (backed by /projects/:id/parties) ----
    getDirectory: async (projectId) => {
        const response = await api.get(`/projects/${projectId}/parties`);
        const parties = response.data?.parties || [];
        const directory = parties.flatMap((party) =>
            (party.persons || []).map((person) => ({
                ...person,
                project_id: Number(projectId),
                party_id: party.id,
                pv_id: party.pv_id,
                contact_id: party.contact_id,
                company_name: party.name,
                category: party.category,
                job_nature: party.job_nature
            }))
        );
        return { ...response.data, directory, count: directory.length };
    },
    getStaff: async () => ({ staff: [] }),

    addDirectoryItem: async (projectId, itemData) => {
        const response = await api.post(`/projects/${projectId}/parties/persons`, itemData);
        return response.data;
    },
    updateDirectoryItem: async (projectId, pdId, itemData) => {
        const response = await api.put(`/projects/${projectId}/parties/persons/${pdId}`, itemData);
        return response.data;
    },
    deleteDirectoryItem: async (projectId, pdId) => {
        const response = await api.delete(`/projects/${projectId}/parties/persons/${pdId}`);
        return response.data;
    },
    syncDirectory: async (projectId, payload) => {
        const response = await api.put(`/projects/${projectId}/parties/sync`, payload);
        return response.data;
    },

    // ---- PROJECT PARTIES ----
    getParties: async (projectId) => {
        const response = await api.get(`/projects/${projectId}/parties`);
        return response.data;
    },
    getAvailableParties: async (projectId, params = {}) => {
        const response = await api.get(`/projects/${projectId}/parties/available`, { params });
        return response.data;
    },
    addParties: async (projectId, partyIds) => {
        const response = await api.post(`/projects/${projectId}/parties`, { parties: partyIds });
        return response.data;
    },
    deleteParty: async (projectId, ppId) => {
        const response = await api.delete(`/projects/${projectId}/parties`, { data: { pp_ids: [ppId] } });
        return response.data;
    },
    getProjectPartyMembers: async (projectId, contactId) => {
        const response = await api.get(`/projects/${projectId}/parties/${contactId}/members`);
        return response.data;
    },
    saveProjectPartyMembers: async (projectId, contactId, personIds) => {
        const response = await api.put(`/projects/${projectId}/parties/${contactId}/members`, {
            person_ids: personIds
        });
        return response.data;
    },
    saveProjectPersonResponsibilities: async (projectId, personId, responsibilities) => {
        const response = await api.patch(
            `/projects/${projectId}/parties/persons/${personId}/responsibilities`,
            { responsibilities }
        );
        return response.data;
    },
    syncParties: async (projectId, payload) => {
        const response = await api.put(`/projects/${projectId}/parties/sync`, payload);
        return response.data;
    },

    // ---- ORGANIZATION CHART ----
    getOrgChart: async (projectId) => {
        const response = await api.get(`/projects/${projectId}/org`);
        return response.data;
    },

    // ---- MEETINGS (Unified Agenda & MoM) ----
    getMeetings: async (projectId) => {
        const response = await api.get(`/projects/${projectId}/meetings`);
        return response.data;
    },
    getMoms: async (projectId) => {
        const response = await api.get(`/projects/${projectId}/meetings`);
        return response.data;
    },
    getMeeting: async (projectId, meetingId) => {
        const response = await api.get(`/projects/${projectId}/meetings/${meetingId}`);
        return response.data;
    },
    createMeeting: async (projectId, data) => {
        const response = await api.post(`/projects/${projectId}/meetings`, data);
        return response.data;
    },
    updateMeeting: async (projectId, meetingId, data) => {
        const response = await api.put(`/projects/${projectId}/meetings/${meetingId}`, data);
        return response.data;
    },
    deleteMeeting: async (projectId, meetingId) => {
        const response = await api.delete(`/projects/${projectId}/meetings/${meetingId}`);
        return response.data;
    }
};
