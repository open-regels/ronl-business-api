import axios from 'axios';
import keycloak from './keycloak';
import { problemMessage, toApiResponse } from '../utils/problem';
import type {
  ApiResponse,
  OperatonVariable,
  HealthResponse,
  ProcessStatusResponse,
  Task,
  HistoricTask,
  ActivityHistoryItem,
  PhaseSwimlaneModel,
  ProcessLineage,
  ZaakmapKeuze,
  ZaakmapProject,
  ZaakmapSjabloonHuidig,
  ZaakmapStructuur,
  CitizenServiceId,
  LogRegel,
  Persoon,
  PlanContent,
  PlanToepassing,
  ProjectenPlanning,
  Projectteam,
  RipOpenTask,
  StandaardplanningVersie,
} from '@ronl/shared';
import type { DocumentLink, InstanceDocumentsData, WorkspaceItem } from './rip-documents.types';
import { getConfig } from '../config';

const API_BASE_URL = getConfig().apiUrl;

const api = axios.create({
  baseURL: API_BASE_URL,
});

api.interceptors.request.use(async (config) => {
  if (keycloak.authenticated) {
    try {
      await keycloak.updateToken(120);
    } catch {
      keycloak.login();
      return Promise.reject(new Error('Session expired'));
    }
  }
  if (keycloak.token) {
    config.headers.Authorization = `Bearer ${keycloak.token}`;
  }
  return config;
});

// Error bodies arrive as RFC 9457 problem details (#216). Normalise them here,
// once, into the ApiResponse shape every `catch` below returns, so the
// components keep reading `res.error?.code` and `res.error?.message`.
api.interceptors.response.use(undefined, (error: unknown) => {
  if (axios.isAxiosError(error) && error.response) {
    error.response.data = toApiResponse(error.response.data);
  }
  return Promise.reject(error);
});

/** The answer, also when the server refuses: its reason is for the person who asked. */
async function metWeigering<T>(
  verzoek: Promise<{ data: ApiResponse<T> }>
): Promise<ApiResponse<T>> {
  try {
    return (await verzoek).data;
  } catch (error: unknown) {
    if (axios.isAxiosError(error) && error.response?.data) return error.response.data;
    throw error;
  }
}

export const businessApi = {
  // ── Health ────────────────────────────────────────────────────────────────

  health: async (): Promise<HealthResponse> => {
    try {
      const response = await api.get<ApiResponse<HealthResponse>>('/health');
      return response.data.data as HealthResponse;
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.data?.data) {
        return err.response.data.data as HealthResponse;
      }
      throw err;
    }
  },

  // ── DMN decisions ─────────────────────────────────────────────────────────

  evaluateDecision: async (decisionKey: string, variables: Record<string, OperatonVariable>) => {
    try {
      const response = await api.post<ApiResponse>(`/decision/${decisionKey}/evaluate`, {
        variables,
      });
      return response.data;
    } catch (error: unknown) {
      if (axios.isAxiosError(error) && error.response?.data) {
        return error.response.data as ApiResponse;
      }
      throw error;
    }
  },

  // ── Process instances ─────────────────────────────────────────────────────

  process: {
    start: async (
      processKey: string,
      variables: Record<string, unknown>,
      businessKey?: string,
      /** Only for R2.1, which starts a project. */
      team?: Projectteam
    ): Promise<ApiResponse<ProcessStatusResponse>> => {
      try {
        const response = await api.post<ApiResponse<ProcessStatusResponse>>(
          `/process/${processKey}/start`,
          { variables, businessKey, team }
        );
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<ProcessStatusResponse>;
        }
        throw error;
      }
    },

    startForm: async (processKey: string): Promise<ApiResponse<unknown>> => {
      const response = await api.get<ApiResponse<unknown>>(`/process/${processKey}/start-form`);
      return response.data;
    },

    status: async (processInstanceId: string): Promise<ApiResponse<ProcessStatusResponse>> => {
      const response = await api.get<ApiResponse<ProcessStatusResponse>>(
        `/process/${processInstanceId}/status`
      );
      return response.data;
    },

    variables: async (processInstanceId: string): Promise<ApiResponse<Record<string, unknown>>> => {
      const response = await api.get<ApiResponse<Record<string, unknown>>>(
        `/process/${processInstanceId}/variables`
      );
      return response.data;
    },

    cancel: async (processInstanceId: string, reason?: string): Promise<ApiResponse> => {
      const response = await api.delete<ApiResponse>(`/process/${processInstanceId}`, {
        data: { reason },
      });
      return response.data;
    },

    history: async (applicantId: string): Promise<ApiResponse<unknown[]>> => {
      const response = await api.get<ApiResponse<unknown[]>>(
        `/process/history?applicantId=${encodeURIComponent(applicantId)}`
      );
      return response.data;
    },

    /** The citizen services the signed-in citizen may start (#344). */
    available: async (): Promise<ApiResponse<{ services: CitizenServiceId[] }>> => {
      const response =
        await api.get<ApiResponse<{ services: CitizenServiceId[] }>>('/process/available');
      return response.data;
    },

    /** The processes the signed-in member of staff may start, by candidate starter group. */
    startable: async (): Promise<
      ApiResponse<{ key: string; name: string; hasStartForm: boolean }[]>
    > => {
      const response =
        await api.get<ApiResponse<{ key: string; name: string; hasStartForm: boolean }[]>>(
          '/process/startable'
        );
      return response.data;
    },

    historicVariables: async (
      processInstanceId: string
    ): Promise<ApiResponse<Record<string, unknown>>> => {
      const response = await api.get<ApiResponse<Record<string, unknown>>>(
        `/process/${processInstanceId}/historic-variables`
      );
      return response.data;
    },

    activityHistory: async (
      processInstanceId: string
    ): Promise<ApiResponse<ActivityHistoryItem[]>> => {
      const response = await api.get<ApiResponse<ActivityHistoryItem[]>>(
        `/process/${processInstanceId}/activity-history`
      );
      return response.data;
    },

    /** The instance's process and the instance that called it (subprocess → main process). */
    lineage: async (processInstanceId: string): Promise<ApiResponse<ProcessLineage>> => {
      const response = await api.get<ApiResponse<ProcessLineage>>(
        `/process/${processInstanceId}/lineage`
      );
      return response.data;
    },

    /** Swimlane model of the process a key currently resolves to under the caller's tenant. */
    swimlane: async (processKey: string): Promise<ApiResponse<PhaseSwimlaneModel>> => {
      const response = await api.get<ApiResponse<PhaseSwimlaneModel>>(
        `/process/definition/key/${encodeURIComponent(processKey)}/swimlane`
      );
      return response.data;
    },

    decisionDocument: async (
      processInstanceId: string
    ): Promise<{ success: boolean; template?: Record<string, unknown> }> => {
      const response = await api.get<{ success: boolean; template?: Record<string, unknown> }>(
        `/process/${processInstanceId}/decision-document`
      );
      return response.data;
    },
  },

  // ── Tasks ─────────────────────────────────────────────────────────────────

  task: {
    list: async (): Promise<ApiResponse<Task[]>> => {
      const response = await api.get<ApiResponse<Task[]>>('/task');
      return response.data;
    },

    get: async (taskId: string): Promise<ApiResponse<Task>> => {
      const response = await api.get<ApiResponse<Task>>(`/task/${taskId}`);
      return response.data;
    },

    formSchema: async (taskId: string): Promise<ApiResponse<unknown>> => {
      const response = await api.get<ApiResponse<unknown>>(`/task/${taskId}/form-schema`);
      return response.data;
    },

    variables: async (taskId: string): Promise<ApiResponse<Record<string, unknown>>> => {
      const response = await api.get<ApiResponse<Record<string, unknown>>>(
        `/task/${taskId}/variables`
      );
      return response.data;
    },

    claim: async (taskId: string): Promise<ApiResponse> => {
      const response = await api.post<ApiResponse>(`/task/${taskId}/claim`);
      return response.data;
    },

    /** Who has a RIP task and who it can go to; for whoever manages it. */
    overzettenNaar: async (
      taskId: string
    ): Promise<ApiResponse<{ taskId: string; assignee: string | null; personen: Persoon[] }>> => {
      const response = await api.get(`/task/${encodeURIComponent(taskId)}/assignee`);
      return response.data;
    },

    zetOver: (taskId: string, assignee: string, reden: string): Promise<ApiResponse> =>
      metWeigering(api.post(`/task/${encodeURIComponent(taskId)}/assignee`, { assignee, reden })),

    /** Sets the action owner's own deadline ('YYYY-MM-DD'), or removes it. */
    eigenDeadline: async (taskId: string, datum: string | null): Promise<ApiResponse> => {
      try {
        const url = `/task/${encodeURIComponent(taskId)}/eigen-deadline`;
        const response = datum
          ? await api.put<ApiResponse>(url, { datum })
          : await api.delete<ApiResponse>(url);
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse;
        }
        throw error;
      }
    },

    complete: async (taskId: string, variables: Record<string, unknown>): Promise<ApiResponse> => {
      const response = await api.post<ApiResponse>(`/task/${taskId}/complete`, { variables });
      return response.data;
    },

    history: async (): Promise<ApiResponse<HistoricTask[]>> => {
      const response = await api.get<ApiResponse<HistoricTask[]>>('/task/history');
      return response.data;
    },
  },

  // ── Public content (no auth required) ────────────────────────────────────

  portal: {
    /**
     * GET /v1/public/nieuws
     * National news from Rijksoverheid — publicly accessible.
     */
    nieuws: async (limit = 10, offset = 0) => {
      type R = ApiResponse<{
        items: NieuwsItem[];
        pagination: { limit: number; offset: number; total: number; hasMore: boolean };
      }>;
      const response = await api.get<R>(`/public/nieuws?limit=${limit}&offset=${offset}`);
      return response.data;
    },

    berichten: async (limit = 10, offset = 0) => {
      type R = ApiResponse<{
        items: BerichtItem[];
        pagination: { limit: number; offset: number; total: number; hasMore: boolean };
      }>;
      const response = await api.get<R>(`/public/berichten?limit=${limit}&offset=${offset}`);
      return response.data;
    },

    productenDiensten: async (
      limit: number = 50
    ): Promise<
      ApiResponse<{
        items: ProductDienstItem[];
        pagination: { limit: number; offset: number; total: number; hasMore: boolean };
      }>
    > => {
      const response = await api.get(`/public/producten-diensten?limit=${limit}`);
      return response.data;
    },

    regelcatalogus: async (
      force = false
    ): Promise<
      ApiResponse<RegelcatalogusData> & { meta?: { cache?: RegelcatalogusCacheMeta } }
    > => {
      const response = await api.get<
        ApiResponse<RegelcatalogusData> & { meta?: { cache?: RegelcatalogusCacheMeta } }
      >(`/public/regelcatalogus${force ? '?refresh=true' : ''}`);
      return response.data;
    },
  },

  hr: {
    profile: async (employeeId: string): Promise<ApiResponse<Record<string, unknown>>> => {
      const response = await api.get<ApiResponse<Record<string, unknown>>>(
        `/hr/onboarding/profile?employeeId=${encodeURIComponent(employeeId)}`
      );
      return response.data;
    },
    completed: async (): Promise<
      ApiResponse<
        Array<{
          id: string;
          startTime: string;
          endTime: string;
          employeeId: string;
          firstName: string;
          lastName: string;
        }>
      >
    > => {
      const response = await api.get('/hr/onboarding/completed');
      return response.data;
    },
  },

  validsign: {
    taskSpec: async (taskId: string): Promise<ApiResponse<SignatureSpec>> => {
      try {
        const response = await api.get<ApiResponse<SignatureSpec>>(
          `/validsign/task/${taskId}/spec`
        );
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<SignatureSpec>;
        }
        throw error;
      }
    },
    createPackage: async (
      taskId: string,
      delivery: 'embedded' | 'email'
    ): Promise<ApiResponse<{ packageId: string; signingUrl?: string; sentTo?: string }>> => {
      try {
        const response = await api.post<
          ApiResponse<{ packageId: string; signingUrl?: string; sentTo?: string }>
        >(`/validsign/task/${taskId}/package`, { delivery });
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<{
            packageId: string;
            signingUrl?: string;
            sentTo?: string;
          }>;
        }
        throw error;
      }
    },
    status: async (taskId: string): Promise<ApiResponse<{ status: SignatureStatus }>> => {
      try {
        const response = await api.get<ApiResponse<{ status: SignatureStatus }>>(
          `/validsign/task/${taskId}/status`
        );
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<{ status: SignatureStatus }>;
        }
        throw error;
      }
    },
  },

  rip: {
    /** Every project's team, plan and own deadlines. */
    projecten: async (): Promise<ApiResponse<ProjectenPlanning>> => {
      const response = await api.get('/rip/projecten');
      return response.data;
    },

    /** The log, newest first: of one project or of everything, from before line `voor`. */
    logboek: async (project?: string, voor?: number): Promise<ApiResponse<LogRegel[]>> => {
      const response = await api.get('/rip/logboek', { params: { project, voor } });
      return response.data;
    },

    bewaarTeam: (sleutel: string, team: Projectteam): Promise<ApiResponse> =>
      metWeigering(api.put(`/rip/projecten/${encodeURIComponent(sleutel)}/team`, team)),

    /** Every version of the standard plan, newest first: the first one counts. */
    planVersies: async (): Promise<ApiResponse<StandaardplanningVersie[]>> => {
      const response = await api.get('/rip/standaardplanning/versies');
      return response.data;
    },

    /** Refused with STANDAARDPLANNING_VEROUDERD when `basisVersie` is no longer the newest. */
    publiceerPlan: (versie: {
      inhoud: PlanContent;
      basisVersie: number;
      aanleiding: string;
      toelichting: string;
      toepassenOp: PlanToepassing;
    }): Promise<ApiResponse<StandaardplanningVersie & { bijgewerkteProjecten: number }>> =>
      metWeigering(api.post('/rip/standaardplanning/versies', versie)),

    phaseActive: async (
      phaseCode: string
    ): Promise<
      ApiResponse<
        Array<{
          id: string;
          businessKey: string | null;
          startTime: string;
          projectNumber: string;
          projectName: string;
          edocsWorkspaceId: string;
          leadRole: string;
        }>
      >
    > => {
      const response = await api.get(`/rip/phases/${encodeURIComponent(phaseCode)}/active`);
      return response.data;
    },

    /** Active instances of EVERY modelled RIP phase in one request, each row
     *  already tagged with its `phaseCode` — the aggregate that lets
     *  useRipActiveAcrossPhases() collapse its former per-phase fan-out. */
    phasesActive: async (): Promise<
      ApiResponse<
        Array<{
          id: string;
          businessKey: string | null;
          startTime: string;
          projectNumber: string;
          projectName: string;
          edocsWorkspaceId: string;
          leadRole: string;
          phaseCode: string;
        }>
      >
    > => {
      const response = await api.get('/rip/phases/active');
      return response.data;
    },

    /** Every open task of every running project, whichever role it is for. */
    openTasks: async (): Promise<ApiResponse<RipOpenTask[]>> => {
      const response = await api.get('/rip/tasks/open');
      return response.data;
    },

    /** Finished instances of every phase in one request, tagged like
     *  phasesActive — the portfolio needs them for projects between phases. */
    phasesCompleted: async (): Promise<
      ApiResponse<
        Array<{
          id: string;
          businessKey: string | null;
          startTime: string;
          endTime: string;
          projectNumber: string;
          projectName: string;
          edocsWorkspaceId: string;
          leadRole: string;
          phaseCode: string;
        }>
      >
    > => {
      const response = await api.get('/rip/phases/completed');
      return response.data;
    },

    /**
     * An instance's documents. `edocs: false` skips the live eDOCS reads
     * (versions, map checklists): for lists of many instances.
     */
    instanceDocuments: async (
      instanceId: string,
      opts: { edocs?: boolean } = {}
    ): Promise<ApiResponse<InstanceDocumentsData>> => {
      const response = await api.get(`/rip/instances/${instanceId}/documents`, {
        params: opts.edocs === false ? { edocs: 'false' } : undefined,
      });
      return response.data;
    },

    /** The instance's eDOCS projectmap, or one folder in it. */
    workspace: async (
      instanceId: string,
      folderId?: string
    ): Promise<
      ApiResponse<{ workspaceId: string; folderId: string | null; items: WorkspaceItem[] }>
    > => {
      const response = await api.get(`/rip/instances/${instanceId}/workspace`, {
        params: folderId ? { folderId } : undefined,
      });
      return response.data;
    },

    linkDocument: async (
      instanceId: string,
      slug: string,
      documentId: string
    ): Promise<ApiResponse<{ slug: string; link: DocumentLink }>> => {
      const response = await api.post(`/rip/instances/${instanceId}/documents/${slug}/link`, {
        documentId,
      });
      return response.data;
    },

    uploadDocument: async (
      instanceId: string,
      slug: string,
      filename: string,
      contentBase64: string
    ): Promise<ApiResponse<{ slug: string; link: DocumentLink }>> => {
      const response = await api.post(`/rip/instances/${instanceId}/documents/${slug}/upload`, {
        filename,
        contentBase64,
      });
      return response.data;
    },

    /** The case folder template: the current version, or the one asked for. */
    zaakmapSjabloon: async (versie?: number): Promise<ApiResponse<ZaakmapSjabloonHuidig>> => {
      try {
        const pad = versie === undefined ? '' : `/versies/${versie}`;
        const response = await api.get(`/rip/zaakmap-sjabloon${pad}`);
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<ZaakmapSjabloonHuidig>;
        }
        throw error;
      }
    },

    /** Records a project's choice, before R2.1 starts. A refused structure names its `item`. */
    kiesZaakmap: async (
      projectNummer: string,
      keuze: { keuze: ZaakmapKeuze; structuur?: ZaakmapStructuur; bestaandId?: string }
    ): Promise<ApiResponse<ZaakmapProject> & { item?: string }> => {
      try {
        const response = await api.put(`/rip/zaakmap/${encodeURIComponent(projectNummer)}`, keuze);
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<ZaakmapProject> & { item?: string };
        }
        throw error;
      }
    },

    /** What a project chose, and the case folder that came of it. */
    zaakmapProject: async (projectNummer: string): Promise<ApiResponse<ZaakmapProject>> => {
      try {
        const response = await api.get(`/rip/zaakmap/${encodeURIComponent(projectNummer)}`);
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<ZaakmapProject>;
        }
        throw error;
      }
    },

    /** Saves the version after `basisVersie`. A refused structure names its `item`. */
    bewaarZaakmapSjabloon: async (
      structuur: ZaakmapStructuur,
      basisVersie: number
    ): Promise<ApiResponse<ZaakmapSjabloonHuidig> & { item?: string }> => {
      try {
        const response = await api.post('/rip/zaakmap-sjabloon', { structuur, basisVersie });
        return response.data;
      } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response?.data) {
          return error.response.data as ApiResponse<ZaakmapSjabloonHuidig> & { item?: string };
        }
        throw error;
      }
    },

    deploymentStatus: async (): Promise<ApiResponse<{ deployedKeys: string[] }>> => {
      const response = await api.get('/rip/phases/deployment-status');
      return response.data;
    },

    phasesCounts: async (): Promise<
      ApiResponse<{ counts: Record<string, { wip: number; gereed: number }> }>
    > => {
      const response = await api.get('/rip/phases/counts');
      return response.data;
    },

    phaseCompleted: async (
      phaseCode: string
    ): Promise<
      ApiResponse<
        Array<{
          id: string;
          businessKey: string | null;
          startTime: string;
          endTime: string;
          projectNumber: string;
          projectName: string;
          edocsWorkspaceId: string;
        }>
      >
    > => {
      const response = await api.get(`/rip/phases/${encodeURIComponent(phaseCode)}/completed`);
      return response.data;
    },

    phaseModel: async (phaseCode: string): Promise<ApiResponse<PhaseSwimlaneModel>> => {
      const response = await api.get(`/rip/phases/${encodeURIComponent(phaseCode)}/model`);
      return response.data;
    },
  },

  admin: {
    auditLogs: async (
      limit = 50,
      offset = 0
    ): Promise<
      ApiResponse<{
        items: AuditLogRecord[];
        pagination: { limit: number; offset: number; total: number; hasMore: boolean };
      }>
    > => {
      const response = await api.get(`/admin/audit?limit=${limit}&offset=${offset}`);
      return response.data;
    },
  },

  besluitvorming: {
    active: async (): Promise<ApiResponse<BesluitListItem[]>> => {
      const response = await api.get('/besluitvorming/active');
      return response.data;
    },

    completed: async (): Promise<ApiResponse<BesluitListItem[]>> => {
      const response = await api.get('/besluitvorming/completed');
      return response.data;
    },
  },

  capacityClaim: {
    active: async (): Promise<
      ApiResponse<
        Array<{
          id: string;
          startTime: string;
          jobTitle: string;
          requestType: string;
          boardDecision: string;
          advisoryGroup: string;
        }>
      >
    > => {
      const response = await api.get('/hr-capacity/active');
      return response.data;
    },

    completed: async (): Promise<
      ApiResponse<
        Array<{
          id: string;
          startTime: string;
          endTime: string;
          jobTitle: string;
          requestType: string;
          boardDecision: string;
          advisoryGroup: string;
        }>
      >
    > => {
      const response = await api.get('/hr-capacity/completed');
      return response.data;
    },

    documents: async (
      instanceId: string
    ): Promise<
      ApiResponse<{
        variables: Record<string, unknown>;
        boardDecisionNotification: Record<string, unknown> | null;
        capacityClaimHandover: Record<string, unknown> | null;
      }>
    > => {
      const response = await api.get(`/hr-capacity/${instanceId}/documents`);
      return response.data;
    },
  },

  edocs: {
    status: async (): Promise<
      ApiResponse<{
        status: 'up' | 'down' | 'stub';
        library?: string;
        stubMode?: boolean;
        latencyMs?: number;
      }>
    > => {
      const response = await api.get('/edocs/status');
      return response.data;
    },
  },

  mcp: {
    async getSources(): Promise<ApiResponse<McpSourceMeta[]>> {
      const response = await api.get('/mcp/sources');
      return response.data;
    },

    getModels: async (): Promise<ApiResponse<LlmModelEntry[]>> => {
      const response = await api.get('/mcp/models');
      return response.data;
    },

    async *chatStream(
      message: string,
      history: Array<{ role: 'user' | 'assistant'; content: string }>,
      sources: string[],
      modelId: string,
      signal?: AbortSignal
    ): AsyncGenerator<McpChatStreamEvent> {
      if (keycloak.authenticated) {
        try {
          await keycloak.updateToken(120);
        } catch {
          keycloak.login();
          return;
        }
      }

      let response: Response;
      try {
        response = await fetch(`${API_BASE_URL}/mcp/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(keycloak.token ? { Authorization: `Bearer ${keycloak.token}` } : {}),
          },
          body: JSON.stringify({ message, history, sources, modelId }),
          signal,
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        yield { type: 'error', message: (err as Error).message ?? 'Network error' };
        return;
      }

      if (!response.ok) {
        let errorMsg = `HTTP ${response.status}`;
        try {
          errorMsg = problemMessage(await response.json(), errorMsg);
        } catch {
          // ignore
        }
        yield { type: 'error', message: errorMsg };
        return;
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const jsonStr = line.slice(6).trim();
              if (jsonStr) {
                try {
                  yield JSON.parse(jsonStr) as McpChatStreamEvent;
                } catch {
                  // ignore malformed SSE line
                }
              }
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    },
  },

  externalStatus: async (): Promise<
    ApiResponse<Record<string, { status: 'up' | 'down'; latency: number }>>
  > => {
    const response = await api.get('/health/external');
    return response.data;
  },

  getBaseUrl: () => API_BASE_URL,
};

// ── LDE public API (no auth required, CORS open) ─────────────────────────

const LDE_API_URL = getConfig().ldeApiUrl;

const ldePublic = axios.create({
  baseURL: LDE_API_URL,
});

export const ldeApi = {
  bundles: {
    public: async (): Promise<ApiResponse<ProcessBundle[]>> => {
      const response = await ldePublic.get<ApiResponse<ProcessBundle[]>>('/bundles/public');
      return response.data;
    },
  },
};

/** A besluit (GedelegeerdBesluitProcess instance) as GET /v1/besluitvorming/* lists it. */
export interface BesluitListItem {
  id: string;
  businessKey: string | null;
  startTime: string;
  endTime: string | null;
  onderwerp: string | null;
  besluitType: string | null;
  financieleGevolgen: number | null;
  uitkomst: string | null;
  huidigeStap: string | null;
  kenmerk: string | null;
  zaaknummer: string | null;
  motivering: string | null;
  voorgesteldBesluit: string | null;
  escalatieReden: string | null;
}

// ── Shared public content types (used by portal methods and the dashboard) ──

export interface NieuwsItem {
  id: string;
  title: string;
  summary: string;
  category: string | null;
  publishedAt: string;
  url: string | null;
  source: { id: string; name: string };
}

export interface BerichtItem {
  id: string;
  subject: string;
  preview: string;
  content: string | null;
  type: 'announcement' | 'maintenance' | 'update';
  status: 'published';
  audience: 'all';
  sender: { id: string; name: string };
  publishedAt: string;
  expiresAt: string | null;
  priority: 'low' | 'normal' | 'high';
  isRead: boolean;
  action: { label: string; url: string } | null;
}

export interface CatalogService {
  uri: string;
  title: string;
  description: string;
}

export interface CatalogOrganization {
  uri: string;
  identifier: string;
  name: string;
  homepage: string | null;
  logo: string | null;
  services: Array<{ uri: string; title: string }>;
}

export interface CatalogConcept {
  uri: string;
  prefLabel: string;
  exactMatch: string | null;
  serviceUri: string;
  serviceTitle: string;
}

export interface CatalogRule {
  serviceTitle: string;
  ruleTitle: string;
  validFrom: string | null;
  confidence: string | null;
  description: string | null;
}

export interface RegelcatalogusData {
  services: CatalogService[];
  organizations: CatalogOrganization[];
  concepts: CatalogConcept[];
  rules: CatalogRule[];
}

export interface RegelcatalogusCacheMeta {
  cached: boolean;
  fetchedAt: string | null;
  ageMs: number | null;
}

export interface AuditLogRecord {
  id: number;
  timestamp: string;
  tenant_id: string;
  user_id: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  details: Record<string, unknown> | null;
  result: 'success' | 'failure' | 'error';
  error_message: string | null;
  request_id: string | null;
}

export type McpChatStreamEvent =
  | { type: 'status'; message: string }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string; code?: string };

export interface McpSourceMeta {
  id: string;
  displayName: string;
  description: string;
  connected: boolean;
}

export interface LlmModelEntry {
  id: string;
  displayName: string;
  providerId: string;
  providerDisplayName: string;
}

export type ProductSoort = 'subsidie' | 'vergunning' | 'bezwaar';

export interface ProductDienstItem {
  id: string;
  title: string;
  description: string;
  url: string;
  audience: ('ondernemer' | 'particulier')[];
  onlineAanvragen: boolean;
  modified: string | null;
  soort: ProductSoort;
}

export interface BundleDeployedForm {
  id: string;
  name: string;
}

export interface BundleDeployedDocument {
  id: string;
  name: string;
}

export interface BundleSubprocess {
  id: string;
  name: string;
  bpmnProcessId: string;
  status: string;
}

export interface ProcessBundle {
  id: string;
  bpmnProcessId: string;
  name: string;
  description?: string;
  processRole: string;
  status: string;
  /** Owning board, tagged at deploy time in LDE (e.g. 'infra-board', 'caseworker'). */
  boardOwner?: string;
  deployedAt: string;
  operatonUrl: string;
  operatonDeploymentId: string;
  linkedDmnTemplates: string[];
  deployedForms: BundleDeployedForm[];
  deployedDocuments: BundleDeployedDocument[];
  subprocesses: BundleSubprocess[];
}

export type SignatureStatus = 'none' | 'sent' | 'completed' | 'declined' | 'failed';

export interface SignatureSpec {
  required: boolean;
  /** True when the backend is in ValidSign stub mode -- signatures are not binding. */
  stubMode?: boolean;
  templateId?: string;
  status?: SignatureStatus;
  packageId?: string;
  signingUrl?: string;
}
