/**
 * Unit tests for EdocsService — both stub mode and the live OpenText eDOCS paths.
 *
 * Motivation: in stub mode none of the live code runs, so flipping
 * EDOCS_STUB_MODE=false exercises connect(), the 401/403 re-auth, workspace
 * search/create, uploadDocument and getWorkspaceDocuments for the first time.
 * These tests pin that behaviour down before the switch.
 *
 * axios is mocked at the module boundary: axios.create() returns a controllable
 * client whose get/post/interceptors we drive per test.
 */

// --- mocks (hoisted above imports; names must start with "mock") ---
const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  delete: jest.fn(),
  interceptors: { request: { use: jest.fn() } },
};

const mockFormAppend = jest.fn();
const mockFormGetHeaders = jest.fn(() => ({
  'content-type': 'multipart/form-data; boundary=mock',
}));

const mockConfig = {
  edocs: {
    baseUrl: 'https://edocs.test/api',
    library: 'DOCUVITT',
    userId: 'svc-user',
    password: 'secret',
    stubMode: true,
    caseFolderCreateEnabled: false,
    caseFolderDepartment: 'B29 INFRA PROJ',
  },
};

jest.mock('axios', () => ({
  __esModule: true,
  default: { create: jest.fn(() => mockClient) },
}));
jest.mock('form-data', () =>
  jest.fn().mockImplementation(() => ({
    append: mockFormAppend,
    getHeaders: mockFormGetHeaders,
  }))
);
jest.mock('@utils/config', () => ({ config: mockConfig }));
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

import { ReauthRequiredError, UserTokenUnavailableError } from '@auth/entra-token.service';
import {
  attributedDocName,
  EdocsAccessDeniedError,
  EdocsCaseFolderIncompleteError,
  EdocsWorkspaceCreateError,
  EdocsService,
  EdocsSessionStore,
  lookupEdocsUserId,
} from './edocs.service';

/** A realistic connect() response carrying both session cookies. */
const connectResponse = {
  headers: {
    'set-cookie': [
      'X-DM-DST=dst-abc-123; Path=/; HttpOnly',
      'X-DM-CSRF-TOKEN=csrf-xyz-789; Path=/',
    ],
  },
};

/** Answer to the case-folder search that follows when no workspace matches. */
const noCaseFolder = { data: { data: { set: { total: 0 }, list: [] } } };

beforeEach(() => {
  jest.clearAllMocks();
  // clearAllMocks keeps queued answers; one a test leaves unused would reach the next.
  mockClient.get.mockReset();
  mockClient.post.mockReset();
  mockClient.delete.mockReset();
  mockConfig.edocs.stubMode = true;
});

describe('EdocsService — stub mode', () => {
  let svc: EdocsService;
  beforeEach(() => {
    mockConfig.edocs.stubMode = true;
    svc = new EdocsService();
  });

  it('simulates a case folder under the id every other stub answer uses', async () => {
    const structuur = { mappen: [], sjablonen: [] };
    expect(await svc.ensureCaseFolder('P-001', 'Weg', structuur)).toEqual({
      workspaceId: (await svc.findWorkspace('P-001'))!.workspaceId,
      workspaceName: 'P-001 Weg',
      created: true,
      gesimuleerd: true,
    });
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('never touches the network', async () => {
    await svc.listWorkspaces();
    await svc.ensureWorkspace('P-001', 'Project One');
    await svc.uploadDocument('ws-1', 'f.pdf', 'YmFzZTY0', { docName: 'Doc', department: 'IVR' });
    await svc.getWorkspaceDocuments('ws-1');
    await svc.getDocumentProfile('doc-1');
    await svc.getDocumentVersions('doc-1');
    await svc.downloadDocumentVersion('doc-1', '1');
    await svc.deleteDocument('doc-1');
    await svc.deleteWorkspace('ws-1');
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.post).not.toHaveBeenCalled();
    expect(mockClient.delete).not.toHaveBeenCalled();
  });

  it('ensureWorkspace derives a deterministic stub id and never reports created', async () => {
    const res = await svc.ensureWorkspace('RIP 2024/07', 'Gebiedsproces');
    expect(res.workspaceId).toBe('stub-ws-RIP-2024-07');
    expect(res.workspaceName).toBe('RIP 2024/07 — Gebiedsproces');
    expect(res.created).toBe(false);
  });

  it('uploadDocument returns a stub doc scoped to the workspace', async () => {
    const res = await svc.uploadDocument('ws-9', 'report.pdf', 'YmFzZTY0', {
      docName: 'Report',
      department: 'IVR',
    });
    expect(res.workspaceId).toBe('ws-9');
    expect(res.documentId).toMatch(/^stub-doc-/);
    expect(res.documentNumber).toMatch(/^STUB-/);
  });

  it('uploadDocument returns a stub doc with a null workspaceId when uploaded standalone', async () => {
    const res = await svc.uploadDocument(null, 'report.pdf', 'YmFzZTY0', {
      docName: 'Report',
      department: 'IVR',
    });
    expect(res.workspaceId).toBeNull();
    expect(res.documentId).toMatch(/^stub-doc-/);
  });

  it('listContents returns a canned workspace with a folder, and a canned folder', async () => {
    const ws = await svc.listContents('workspace', 'ws-1');
    expect(ws.some((i) => i.isFolder)).toBe(true);
    const folder = await svc.listContents('folder', 'f-1');
    expect(folder.every((i) => !i.isFolder)).toBe(true);
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('addReference files nothing in stub mode', async () => {
    await svc.addReference('d', 'w', 'n');
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('findFolder accepts any number in stub mode', async () => {
    await expect(svc.findFolder('3317829')).resolves.toEqual({
      id: '3317829',
      name: 'Zaakmap 3317829',
    });
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('findWorkspace returns a deterministic stub workspace', async () => {
    await expect(svc.findWorkspace('RIP 2024/07')).resolves.toEqual({
      workspaceId: 'stub-ws-RIP-2024-07',
      workspaceName: 'RIP 2024/07',
    });
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('getWorkspaceDocuments returns the canned two-document list', async () => {
    const docs = await svc.getWorkspaceDocuments('ws-1');
    expect(docs).toHaveLength(2);
    expect(docs[0]).toMatchObject({ documentNumber: '2993898' });
  });

  it('healthCheck reports stub status, reachable and authenticated', async () => {
    await expect(svc.healthCheck()).resolves.toEqual({
      status: 'stub',
      reachable: true,
      authenticated: true,
    });
  });

  it('getDocumentProfile returns a canned profile', async () => {
    const profile = await svc.getDocumentProfile('doc-1');
    expect(profile).toMatchObject({ DOCNUMBER: 'STUB-doc-1' });
  });

  it('getDocumentVersions returns a single canned version', async () => {
    const versions = await svc.getDocumentVersions('doc-1');
    expect(versions).toEqual([{ id: 'doc-1-v1', version: '1' }]);
  });

  it('downloadDocumentVersion returns decodable stub content', async () => {
    const res = await svc.downloadDocumentVersion('doc-1', '1');
    expect(Buffer.from(res.contentBase64, 'base64').toString()).toContain('doc-1');
  });

  it('deleteDocument and deleteWorkspace resolve without touching the network', async () => {
    await expect(svc.deleteDocument('doc-1')).resolves.toBeUndefined();
    await expect(svc.deleteWorkspace('ws-1')).resolves.toBeUndefined();
  });
});

describe('EdocsService — live mode', () => {
  let svc: EdocsService;
  beforeEach(() => {
    mockConfig.edocs.stubMode = false;
    svc = new EdocsService();
  });

  describe('connect()', () => {
    it('extracts X-DM-DST + CSRF cookies and authenticates before the request', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse); // connect
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [{ id: '1' }] } } });

      await svc.listWorkspaces();

      // connect posted to the 'connect' endpoint with the configured credentials
      expect(mockClient.post).toHaveBeenCalledWith('connect', {
        data: { userid: 'svc-user', password: 'secret', library: 'DOCUVITT' },
      });
      // only one connect for the first call
      expect(mockClient.post).toHaveBeenCalledTimes(1);
    });

    it('throws when the connect response lacks the X-DM-DST cookie', async () => {
      mockClient.post.mockResolvedValueOnce({
        headers: { 'set-cookie': ['X-DM-CSRF-TOKEN=only-csrf; Path=/'] },
      });
      await expect(svc.listWorkspaces()).rejects.toThrow(/X-DM-DST cookie was absent/);
    });

    it('throws the absent-cookie error when the response carries no set-cookie header at all', async () => {
      mockClient.post.mockResolvedValueOnce({ headers: {} });
      await expect(svc.listWorkspaces()).rejects.toThrow(/X-DM-DST cookie was absent/);
    });

    it('accepts a single set-cookie string instead of an array', async () => {
      mockClient.post.mockResolvedValueOnce({
        headers: { 'set-cookie': 'X-DM-DST=single-dst; Path=/; HttpOnly' },
      });
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });

      await svc.listWorkspaces();

      const interceptor = mockClient.interceptors.request.use.mock.calls[0][0] as (c: {
        headers: Record<string, string>;
      }) => { headers: Record<string, string> };
      const cfg = interceptor({ headers: {} });
      // No CSRF cookie in the response → only the DST value is stored.
      expect(cfg.headers['Cookie']).toBe('X-DM-DST=single-dst');
      expect(cfg.headers['X-DM-DST']).toBe('single-dst');
    });

    it('propagates an upstream error when connect() is rejected (e.g. account lockout)', async () => {
      mockClient.post.mockRejectedValueOnce({
        response: {
          status: 400,
          data: { ERROR: { message: 'The referenced account is currently locked out' } },
        },
      });
      await expect(svc.listWorkspaces()).rejects.toMatchObject({ response: { status: 400 } });
    });

    it('caches the session — a second call does not re-connect', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });

      await svc.listWorkspaces();
      await svc.listWorkspaces();

      expect(mockClient.post).toHaveBeenCalledTimes(1); // connect only once
      expect(mockClient.get).toHaveBeenCalledTimes(2);
    });
  });

  describe('withAuth re-authentication', () => {
    it('re-connects once on a 401 and retries the operation', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse) // initial connect
        .mockResolvedValueOnce(connectResponse); // re-connect after 401
      mockClient.get
        .mockRejectedValueOnce({ response: { status: 401 } }) // first attempt
        .mockResolvedValueOnce({ data: { data: { list: [{ id: 'ok' }] } } }); // retry

      const res = await svc.listWorkspaces();

      expect(res).toEqual([{ id: 'ok' }]);
      expect(mockClient.post).toHaveBeenCalledTimes(2); // connect twice
    });

    it('propagates non-auth errors without retrying', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockRejectedValueOnce({ response: { status: 500 } });

      await expect(svc.listWorkspaces()).rejects.toEqual({ response: { status: 500 } });
      expect(mockClient.post).toHaveBeenCalledTimes(1); // no re-connect
    });
  });

  describe('ensureWorkspace()', () => {
    it('returns the existing workspace when the search matches (created:false)', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({
        // Flat list item shape, confirmed live — not nested under `.data`.
        data: {
          data: {
            list: [
              { id: 'ws-other', DOCNAME: 'P-0010' },
              { id: 'ws-existing', DOCNAME: 'P-001 — Old' },
            ],
          },
        },
      });

      const res = await svc.ensureWorkspace('P-001', 'Project One');

      expect(res).toEqual({
        workspaceId: 'ws-existing',
        workspaceName: 'P-001 — Old',
        created: false,
      });
      expect(mockClient.post).toHaveBeenCalledTimes(1); // connect only, no create
    });

    it('creates a new workspace when the search is empty (created:true)', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(noCaseFolder) // connect
        .mockResolvedValueOnce({ data: { data: { id: 'ws-new' } } }); // create
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } }); // empty search

      const res = await svc.ensureWorkspace('P-002', 'Project Two');

      expect(res).toEqual({
        workspaceId: 'ws-new',
        workspaceName: 'P-002 — Project Two',
        created: true,
      });
      // create posted the workspace DOCNAME
      const createCall = mockClient.post.mock.calls[2];
      expect(createCall[0]).toBe('workspaces');
      expect(createCall[1].data.DOCNAME).toBe('P-002 — Project Two');
    });

    it('a refused create is an EdocsWorkspaceCreateError carrying the HTTP status', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(noCaseFolder)
        .mockRejectedValueOnce(
          Object.assign(new Error('Request failed with status code 500'), {
            isAxiosError: true,
            response: { status: 500, data: {} },
          })
        );
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });

      const err = await svc.ensureWorkspace('P-005', 'Five').catch((e: unknown) => e);

      expect(err).toBeInstanceOf(EdocsWorkspaceCreateError);
      expect(err).toMatchObject({
        code: 'EDOCS_WORKSPACE_CREATE_REFUSED',
        status: 500,
        projectNumber: 'P-005',
      });
    });

    it('a failing search stays an ordinary error', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockRejectedValueOnce(
        Object.assign(new Error('Request failed with status code 502'), {
          isAxiosError: true,
          response: { status: 502, data: {} },
        })
      );

      const err = await svc.ensureWorkspace('P-006', 'Six').catch((e: unknown) => e);

      expect(err).not.toBeInstanceOf(EdocsWorkspaceCreateError);
      expect((err as Error).message).toBe('Request failed with status code 502');
    });

    it('reads the new id from the flat list shape when the server returns one', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(noCaseFolder)
        .mockResolvedValueOnce({ data: { data: { list: [{ id: 'ws-flat' }] } } });
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });

      const res = await svc.ensureWorkspace('P-003', 'Project Three');

      expect(res.workspaceId).toBe('ws-flat');
    });

    it('treats a search response without a list as no match and reads a top-level new id', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(noCaseFolder)
        .mockResolvedValueOnce({ data: { id: 'ws-top' } }); // create — id only at the top level
      mockClient.get.mockResolvedValueOnce({ data: {} }); // search — no data.list

      const res = await svc.ensureWorkspace('P-004', 'Project Four');

      expect(res).toEqual({
        workspaceId: 'ws-top',
        workspaceName: 'P-004 — Project Four',
        created: true,
      });
    });
  });

  describe('addReference()', () => {
    const profile = (ITEM_TYPE: string) => ({ data: { data: { ITEM_TYPE, APP_ID: 'FOLDER' } } });

    it.each([
      ['W', 'workspaces'],
      ['F', 'folders'],
    ])('files a document into a container of ITEM_TYPE %s as %s', async (itemType, type) => {
      mockClient.get.mockResolvedValueOnce(profile(itemType));
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ status: 200, data: {} });
      await svc.addReference('3350335', '3350334', 'RIP21-TEST001');
      expect(mockClient.get).toHaveBeenCalledWith('documents/3350334/profile', {
        params: { library: 'DOCUVITT' },
      });
      expect(mockClient.post).toHaveBeenLastCalledWith(
        'documents/3350335/references',
        { data: [{ id: '3350334', type, lib: 'DOCUVITT', docname: 'RIP21-TEST001' }] },
        { params: { library: 'DOCUVITT' } }
      );
    });

    it('passes a refusal on to the caller', async () => {
      mockClient.get.mockResolvedValueOnce(profile('W'));
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockRejectedValueOnce(new Error('500'));
      await expect(svc.addReference('d', 'w', 'n')).rejects.toThrow('500');
    });

    // Seen live, 21 Dec 2026: an account that may read the folder but not add
    // to it gets HTTP 206, which axios counts as a success.
    it('fails on a 206 that carries an error list', async () => {
      mockClient.get.mockResolvedValueOnce(profile('F'));
      mockClient.post.mockResolvedValueOnce(connectResponse).mockResolvedValueOnce({
        status: 206,
        data: {
          data: {
            error_list: [
              {
                message: 'U bent niet gemachtigd de gevraagde bewerking uit te voeren.',
                code: '0X8004013A',
              },
            ],
          },
        },
      });
      await expect(svc.addReference('d', 'f', 'n')).rejects.toThrow('U bent niet gemachtigd');
    });
  });

  // An Infra case folder is an ordinary eDOCS folder, not a workspace. Shapes
  // confirmed on the test library, 21 Dec 2026 (3317829 and 2389312).
  describe('the Infra case folder of a project', () => {
    const list = (items: unknown[]) => ({
      data: { data: { set: { total: items.length }, list: items } },
    });
    const folder = (id: string, DOCNAME: string) => ({
      id,
      DOCNAME,
      type: 'folders',
      ITEM_TYPE: 'F',
    });
    const noWorkspaces = list([]);

    it('is found by project number when there is no workspace', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(list([folder('3317829', '28103 Houtribweg E-A6')]));
      mockClient.get
        .mockResolvedValueOnce(noWorkspaces)
        .mockResolvedValueOnce(list([folder('3317832', '28103-00 Verkenningen')]));

      await expect(svc.findWorkspace('28103')).resolves.toEqual({
        workspaceId: '3317829',
        workspaceName: '28103 Houtribweg E-A6',
      });
      expect(mockClient.post).toHaveBeenLastCalledWith(
        'searches/evaluation',
        {
          data: {
            FORM_NAME: 'D_INTERN_NIEUW',
            criteria: { DOCNAME: '28103 *', APP_ID: 'FOLDER' },
          },
        },
        { params: { library: 'DOCUVITT', max: 50 } }
      );
    });

    it('is the match with numbered subfolders, not another folder of the project', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(
          list([
            folder('2714819', '21104 Raming Eemmeerdijk'),
            folder('2389312', '21104 EEMMEERDIJK'),
            folder('1', '21104-10 Projectmanagement'),
            { id: '2', DOCNAME: '21104 Projectraming', type: 'documents', ITEM_TYPE: 'D' },
          ])
        );
      mockClient.get.mockImplementation((url: string) =>
        Promise.resolve(
          url === 'folders/2389312'
            ? list([folder('2288736', '21104-00 Verkenningen')])
            : url === 'folders/2714819'
              ? list([{ id: '9', DOCNAME: '21104-10 Gunning', type: 'documents', ITEM_TYPE: 'D' }])
              : noWorkspaces
        )
      );

      await expect(svc.findWorkspace('21104')).resolves.toMatchObject({ workspaceId: '2389312' });
    });

    it('is not guessed when two folders qualify', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(list([folder('1', '5 A'), folder('2', '5 B')]));
      mockClient.get.mockImplementation((url: string) =>
        Promise.resolve(url === 'workspaces' ? noWorkspaces : list([folder('3', '5-00 X')]))
      );
      await expect(svc.findWorkspace('5')).rejects.toThrow(
        'Meer dan één zaakmap gevonden voor 5: 1, 2.'
      );
    });

    it('is not searched for with a number that holds search characters', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce(noWorkspaces);
      await expect(svc.findWorkspace('2*,3')).resolves.toBeNull();
      expect(mockClient.post).toHaveBeenCalledTimes(1); // connect only
    });

    it('is used by ensureWorkspace instead of creating a workspace', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce(list([folder('3317829', '28103 Houtribweg E-A6')]));
      mockClient.get
        .mockResolvedValueOnce(noWorkspaces)
        .mockResolvedValueOnce(list([folder('3317832', '28103-00 Verkenningen')]));
      await expect(svc.ensureWorkspace('28103', 'Houtribweg')).resolves.toEqual({
        workspaceId: '3317829',
        workspaceName: '28103 Houtribweg E-A6',
        created: false,
      });
      expect(mockClient.post).toHaveBeenCalledTimes(2); // connect and search, no create
    });
  });

  describe('findFolder()', () => {
    const profile = (data: object) => ({ data: { data } });
    beforeEach(() => mockClient.post.mockResolvedValueOnce(connectResponse));

    it.each(['F', 'W'])('gives a container of ITEM_TYPE %s with its name', async (ITEM_TYPE) => {
      mockClient.get.mockResolvedValueOnce(profile({ ITEM_TYPE, DOCNAME: '28103 Houtribweg' }));
      await expect(svc.findFolder('3317829')).resolves.toEqual({
        id: '3317829',
        name: '28103 Houtribweg',
      });
    });

    it('names it by its number when eDOCS gives no name', async () => {
      mockClient.get.mockResolvedValueOnce(profile({ ITEM_TYPE: 'F' }));
      await expect(svc.findFolder('1')).resolves.toEqual({ id: '1', name: '1' });
    });

    it('is null for a document', async () => {
      mockClient.get.mockResolvedValueOnce(profile({ ITEM_TYPE: 'D', DOCNAME: 'Raming' }));
      await expect(svc.findFolder('3350476')).resolves.toBeNull();
    });

    it('is null for a number eDOCS does not know', async () => {
      mockClient.get.mockRejectedValueOnce(
        Object.assign(new Error('400'), {
          response: { status: 400, data: { ERROR: { rapi_code: '0X800401C3' } } },
        })
      );
      await expect(svc.findFolder('999999999')).resolves.toBeNull();
    });

    it('passes any other failure on', async () => {
      mockClient.get.mockRejectedValueOnce(new Error('timeout'));
      await expect(svc.findFolder('1')).rejects.toThrow('timeout');
    });
  });

  describe('findWorkspace()', () => {
    // The DM server ignores `filter` on GET /workspaces (test library, 24 Nov
    // 2026): it returns every workspace, so the match is made here.
    const page = (items: Array<{ id: unknown; DOCNAME: string }>, total = items.length) => ({
      data: { data: { set: { total }, list: items } },
    });
    const ALL = [
      { id: 3349682, DOCNAME: 'test workspace' },
      { id: 3350332, DOCNAME: 'RIP21-TEST' },
      { id: 3350333, DOCNAME: 'RIP21-TEST001 — Test project' },
      { id: 3350334, DOCNAME: 'RIP21-TEST001' },
    ];

    it('matches the project number itself, not the first workspace eDOCS lists', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce(page(ALL));
      await expect(svc.findWorkspace('RIP21-TEST001')).resolves.toEqual({
        workspaceId: '3350334',
        workspaceName: 'RIP21-TEST001',
      });
      expect(mockClient.get).toHaveBeenCalledWith('workspaces', {
        params: { library: 'DOCUVITT', start: 0, max: 200 },
      });
      expect(mockClient.post).toHaveBeenCalledTimes(1); // the login only
    });

    it('takes "number — name" when there is no exact name, case-insensitively', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce(page(ALL.filter((w) => w.id !== 3350334)));
      await expect(svc.findWorkspace('rip21-test001')).resolves.toEqual({
        workspaceId: '3350333',
        workspaceName: 'RIP21-TEST001 — Test project',
      });
    });

    it('never matches a longer project number: RIP21-TEST is not RIP21-TEST001', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse).mockResolvedValueOnce(noCaseFolder);
      mockClient.get.mockResolvedValueOnce(
        page([
          { id: 1, DOCNAME: 'RIP21-TEST001' },
          { id: 2, DOCNAME: 'RIP21-TEST0012' },
        ])
      );
      await expect(svc.findWorkspace('RIP21-TEST')).resolves.toBeNull();
    });

    it('returns null when no workspace is named after the project', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse).mockResolvedValueOnce(noCaseFolder);
      mockClient.get.mockResolvedValueOnce(page(ALL));
      await expect(svc.findWorkspace('ZZZ-NO-SUCH-PROJECT')).resolves.toBeNull();
    });

    it('pages through the list until it finds the workspace', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      const first = Array.from({ length: 200 }, (_, n) => ({ id: n, DOCNAME: `other-${n}` }));
      mockClient.get
        .mockResolvedValueOnce(page(first, 201))
        .mockResolvedValueOnce(page([{ id: 999, DOCNAME: 'P-1' }], 201));
      await expect(svc.findWorkspace('P-1')).resolves.toMatchObject({ workspaceId: '999' });
      expect(mockClient.get.mock.calls[1][1].params).toMatchObject({ start: 200, max: 200 });
    });

    it('asks nothing for an empty project number', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      await expect(svc.findWorkspace('  ')).resolves.toBeNull();
      expect(mockClient.get).not.toHaveBeenCalled();
    });
  });

  describe('list endpoints without a list in the response', () => {
    beforeEach(() => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({ data: {} });
    });

    it('listWorkspaces returns an empty array', async () => {
      await expect(svc.listWorkspaces()).resolves.toEqual([]);
    });

    it('getWorkspaceDocuments returns an empty array', async () => {
      await expect(svc.getWorkspaceDocuments('ws-1')).resolves.toEqual([]);
    });

    it('getDocumentVersions returns an empty array', async () => {
      await expect(svc.getDocumentVersions('doc-1')).resolves.toEqual([]);
    });
  });

  describe('uploadDocument()', () => {
    const lastProfileData = (): Record<string, unknown> => {
      const call = mockFormAppend.mock.calls.find((c) => c[0] === 'data');
      return JSON.parse(call![1] as string) as Record<string, unknown>;
    };

    it('posts a real multipart body (data + file parts) to documents', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ data: { data: { list: [{ id: 'doc-1', DOCNUM: '555' }] } } });

      const res = await svc.uploadDocument('42', 'a.pdf', 'YmFzZTY0', {
        docName: 'Intake',
        department: 'IVR',
        formName: 'RIP_FORM',
      });

      expect(res).toEqual({ documentId: 'doc-1', documentNumber: '555', workspaceId: '42' });

      const uploadCall = mockClient.post.mock.calls[1];
      expect(uploadCall[0]).toBe('documents');
      expect(uploadCall[2]).toMatchObject({
        params: { library: 'DOCUVITT' },
        headers: { 'content-type': 'multipart/form-data; boundary=mock' },
      });

      const profileData = lastProfileData();
      expect(profileData).toMatchObject({
        DOCNAME: 'Intake',
        APP_ID: 'DEFAULT',
        UV_AFD_NAAM: 'IVR',
        _restapi: { form_name: 'RIP_FORM', ref: { type: 'workspace', id: 42, lib: 'DOCUVITT' } },
      });

      const fileAppendCall = mockFormAppend.mock.calls.find((c) => c[0] === 'file');
      expect(fileAppendCall![2]).toMatchObject({ filename: 'a.pdf' });
      expect(Buffer.isBuffer(fileAppendCall![1])).toBe(true);
    });

    it('records the author in the title and keeps the service account as AUTHOR_ID', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ data: { data: { list: [{ id: 'doc-a', DOCNUM: '1' }] } } });

      await svc.uploadDocument(null, 'a.pdf', 'YmFzZTY0', {
        docName: 'Signed',
        department: 'IVR',
        author: { email: 'a@flevoland.nl', name: 'An Example' },
      });

      expect(lastProfileData()).toMatchObject({
        DOCNAME: 'Signed — namens An Example (a@flevoland.nl)',
        AUTHOR_ID: 'svc-user',
        TYPIST_ID: 'svc-user',
      });
    });

    it('keeps the title as given without an author', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ data: { data: { list: [{ id: 'doc-c', DOCNUM: '3' }] } } });

      await svc.uploadDocument(null, 'c.pdf', 'YmFzZTY0', { docName: 'Plain', department: 'IVR' });

      expect(lastProfileData().DOCNAME).toBe('Plain');
    });

    it('defaults APP_ID to DEFAULT and omits form_name when no formName is supplied', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ data: { data: { list: [{ id: 'doc-2' }] } } });

      const res = await svc.uploadDocument('7', 'b.pdf', 'YmFzZTY0', {
        docName: 'Plain',
        department: 'IVR',
      });

      const profileData = lastProfileData();
      expect(profileData.APP_ID).toBe('DEFAULT');
      expect((profileData._restapi as { form_name?: string }).form_name).toBeUndefined();
      expect((profileData._restapi as { ref: { id: number } }).ref.id).toBe(7);
      // DOCNUM absent → falls back to documentId
      expect(res.documentNumber).toBe('doc-2');
    });

    it('rejects when the DM server reports a validation error_list (HTTP 206)', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse).mockResolvedValueOnce({
        data: {
          data: {
            error_list: [{ object: 'a.pdf', message: 'unknown linked application' }],
          },
        },
      });

      await expect(
        svc.uploadDocument('1', 'a.pdf', 'YmFzZTY0', { docName: 'X', department: 'IVR' })
      ).rejects.toThrow(/unknown linked application/);
    });

    it('falls back to a generic reason when no error_list entry carries a message', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse).mockResolvedValueOnce({
        data: { data: { error_list: [{ object: 'a.pdf', code: 'E1' }] } },
      });

      await expect(
        svc.uploadDocument('1', 'a.pdf', 'YmFzZTY0', { docName: 'X', department: 'IVR' })
      ).rejects.toThrow('eDOCS rejected the document upload: unknown validation error');
    });

    it('reads the document id from data.data.id when the response has no list', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ data: { data: { id: 'doc-nested', DOCNUMBER: '777' } } });

      const res = await svc.uploadDocument('1', 'a.pdf', 'YmFzZTY0', {
        docName: 'X',
        department: 'IVR',
      });

      expect(res).toEqual({ documentId: 'doc-nested', documentNumber: '777', workspaceId: '1' });
    });

    it('reads the document id from a top-level id as the last resort', async () => {
      mockClient.post
        .mockResolvedValueOnce(connectResponse)
        .mockResolvedValueOnce({ data: { id: 'doc-top' } });

      const res = await svc.uploadDocument('1', 'a.pdf', 'YmFzZTY0', {
        docName: 'X',
        department: 'IVR',
      });

      // No DOCNUM or DOCNUMBER anywhere → the number falls back to the id.
      expect(res).toEqual({ documentId: 'doc-top', documentNumber: 'doc-top', workspaceId: '1' });
    });

    describe('standalone (workspaceId: null) — the confirmed-working path', () => {
      it('defaults form_name to D_INTERN_NIEUW and omits ref', async () => {
        mockClient.post
          .mockResolvedValueOnce(connectResponse)
          .mockResolvedValueOnce({ data: { data: { list: [{ id: 'doc-3', DOCNUM: '999' }] } } });

        const res = await svc.uploadDocument(null, 'c.pdf', 'YmFzZTY0', {
          docName: 'Standalone',
          department: 'IVR',
        });

        expect(res).toEqual({ documentId: 'doc-3', documentNumber: '999', workspaceId: null });

        const profileData = lastProfileData();
        expect(profileData._restapi).toEqual({ form_name: 'D_INTERN_NIEUW' });
      });

      it('respects an explicit formName override', async () => {
        mockClient.post
          .mockResolvedValueOnce(connectResponse)
          .mockResolvedValueOnce({ data: { data: { list: [{ id: 'doc-4' }] } } });

        await svc.uploadDocument(null, 'd.pdf', 'YmFzZTY0', {
          docName: 'Standalone',
          department: 'IVR',
          formName: 'CUSTOM_FORM',
        });

        const profileData = lastProfileData();
        expect(profileData._restapi).toEqual({ form_name: 'CUSTOM_FORM' });
      });
    });
  });

  describe('getWorkspaceDocuments()', () => {
    it('maps the raw eDOCS list into id/name/documentNumber', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({
        data: {
          data: {
            // Flat list item shape, confirmed live — not nested under `.data`.
            list: [
              { id: 'd1', DOCNAME: 'one.pdf', DOCNUM: '111' },
              { id: 'd2', DOCNAME: 'two.pdf', DOCNUM: '222' },
            ],
          },
        },
      });

      const docs = await svc.getWorkspaceDocuments('ws-1');

      expect(docs).toEqual([
        { id: 'd1', name: 'one.pdf', documentNumber: '111' },
        { id: 'd2', name: 'two.pdf', documentNumber: '222' },
      ]);
    });
  });

  describe('listContents()', () => {
    const list = (items: unknown[]) => ({ data: { data: { list: items } } });

    it('lists a workspace through workspaces/{id}', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce(
        list([
          // The item shape confirmed on the test library, 23 Nov 2026.
          {
            id: 'd1',
            DOCNAME: 'Raming.xlsx',
            DOCNUM: 111,
            type: 'documents',
            ITEM_TYPE: 'D',
            'VS.VERSION_LABEL': '3',
            LAST_EDIT_DATE: '2026-11-20 10:00:00 UTC',
            AUTHOR_ID: 'GEEN',
            TYPIST_ID: 'TESTUSER001',
          },
          {
            id: 'f1',
            DOCNAME: 'V&G',
            DOCNUM: '222',
            type: 'folders',
            ITEM_TYPE: 'F',
            FULL_NAME: 'J. de Vries',
            TYPIST_ID: 'TESTUSER001',
          },
        ])
      );
      const items = await svc.listContents('workspace', 'ws-1');
      expect(mockClient.get).toHaveBeenCalledWith('workspaces/ws-1', expect.anything());
      expect(items).toEqual([
        {
          id: 'd1',
          name: 'Raming.xlsx',
          documentNumber: '111',
          isFolder: false,
          version: '3',
          modified: '2026-11-20 10:00:00 UTC',
          author: 'TESTUSER001',
        },
        {
          id: 'f1',
          name: 'V&G',
          documentNumber: '222',
          isFolder: true,
          version: null,
          modified: null,
          author: 'J. de Vries',
        },
      ]);
    });

    it('lists a folder through folders/{id}, falling back to the id for name and number', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce(list([{ id: 'd9' }]));
      const items = await svc.listContents('folder', 'f1');
      expect(mockClient.get).toHaveBeenCalledWith('folders/f1', expect.anything());
      expect(items).toEqual([
        {
          id: 'd9',
          name: 'd9',
          documentNumber: 'd9',
          isFolder: false,
          version: null,
          modified: null,
          author: null,
        },
      ]);
    });

    it('lists a document the workspace references more than once only once', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce(
        list([
          { id: '3349683', DOCNAME: 'TestGRS melding', DOCNUM: '3349683', 'FI.SYSTEM_ID': '1' },
          { id: '3349683', DOCNAME: 'TestGRS melding', DOCNUM: '3349683', 'FI.SYSTEM_ID': '2' },
          { id: '3349684', DOCNAME: 'test123123', DOCNUM: '3349684', type: 'folders' },
        ])
      );
      const items = await svc.listContents('workspace', '3349682');
      expect(items.map((i) => i.id)).toEqual(['3349683', '3349684']);
    });

    it('is empty without a list in the response', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({ data: {} });
      await expect(svc.listContents('folder', 'f1')).resolves.toEqual([]);
    });
  });

  describe('getDocumentProfile()', () => {
    it('returns the raw profile data', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({
        data: { data: { DOCNAME: 'report.pdf', DOCNUMBER: '999' } },
      });

      const profile = await svc.getDocumentProfile('doc-1');

      expect(profile).toEqual({ DOCNAME: 'report.pdf', DOCNUMBER: '999' });
      expect(mockClient.get).toHaveBeenCalledWith('documents/doc-1/profile', {
        params: { library: 'DOCUVITT' },
      });
    });

    it('returns the response body itself when it is not wrapped in data', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({ data: { DOCNAME: 'flat.pdf' } });

      await expect(svc.getDocumentProfile('doc-1')).resolves.toEqual({ DOCNAME: 'flat.pdf' });
    });

    it('returns an empty profile when the response has no body', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({});

      await expect(svc.getDocumentProfile('doc-1')).resolves.toEqual({});
    });
  });

  describe('getDocumentVersions()', () => {
    it('maps the raw eDOCS list into id (VERSION_ID) / version (VERSION label)', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({
        // Flat list item shape, confirmed live — no nested `.data`, no `id` field.
        data: {
          data: {
            list: [
              { VERSION_ID: '4171013', VERSION: '1' },
              { VERSION_ID: '4171014', VERSION: '2' },
            ],
          },
        },
      });

      const versions = await svc.getDocumentVersions('doc-1');

      expect(versions).toEqual([
        { id: '4171013', version: '1' },
        { id: '4171014', version: '2' },
      ]);
    });
  });

  describe('downloadDocumentVersion()', () => {
    it('base64-encodes the raw response bytes, requesting an arraybuffer', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({ data: Buffer.from('%PDF-1.4 raw bytes') });

      const res = await svc.downloadDocumentVersion('doc-1', '0');

      expect(res).toEqual({
        contentBase64: Buffer.from('%PDF-1.4 raw bytes').toString('base64'),
      });
      expect(mockClient.get).toHaveBeenCalledWith('documents/doc-1/versions/0', {
        params: { library: 'DOCUVITT' },
        responseType: 'arraybuffer',
      });
    });
  });

  describe('deleteDocument() / deleteWorkspace()', () => {
    it('deleteDocument issues a DELETE against the document resource', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.delete.mockResolvedValueOnce({});

      await svc.deleteDocument('doc-1');

      expect(mockClient.delete).toHaveBeenCalledWith('documents/doc-1', {
        params: { library: 'DOCUVITT' },
      });
    });

    it('deleteWorkspace issues a DELETE against the workspace resource', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.delete.mockResolvedValueOnce({});

      await svc.deleteWorkspace('ws-1');

      expect(mockClient.delete).toHaveBeenCalledWith('workspaces/ws-1', {
        params: { library: 'DOCUVITT' },
      });
    });

    it('propagates an upstream error from a failed delete', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.delete.mockRejectedValueOnce({ response: { status: 404 } });

      await expect(svc.deleteDocument('missing')).rejects.toMatchObject({
        response: { status: 404 },
      });
    });
  });

  describe('healthCheck()', () => {
    it('reports up + authenticated when reachable and login succeeds', async () => {
      mockClient.get.mockResolvedValueOnce({ data: {} }); // libraries reachability
      mockClient.post.mockResolvedValueOnce(connectResponse); // login probe
      const res = await svc.healthCheck();
      expect(res).toMatchObject({ status: 'up', reachable: true, authenticated: true });
      expect(typeof res.latency).toBe('number');
    });

    it('reports down + unreachable when the libraries probe fails', async () => {
      mockClient.get.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const res = await svc.healthCheck();
      expect(res).toMatchObject({
        status: 'down',
        reachable: false,
        authenticated: false,
        error: 'ECONNREFUSED',
      });
    });

    it('reports reachable-but-not-authenticated when login fails (e.g. lockout)', async () => {
      mockClient.get.mockResolvedValueOnce({ data: {} }); // reachable
      mockClient.post.mockRejectedValueOnce({
        response: { status: 400, data: { ERROR: { message: 'account is currently locked out' } } },
      });
      const res = await svc.healthCheck();
      expect(res).toMatchObject({
        status: 'down',
        reachable: true,
        authenticated: false,
        error: 'account is currently locked out',
      });
    });

    it('reports rapi_details when the eDOCS error message is empty', async () => {
      mockClient.get.mockResolvedValueOnce({ data: {} }); // reachable
      mockClient.post.mockRejectedValueOnce({
        response: {
          status: 401,
          data: {
            ERROR: {
              message: '  ',
              rapi_details: ['Logon failure', '', 'unknown user name or bad password'],
            },
          },
        },
      });
      const res = await svc.healthCheck();
      expect(res).toMatchObject({
        status: 'down',
        authenticated: false,
        error: 'Logon failure; unknown user name or bad password',
      });
    });

    it('caches a failed login probe to avoid hammering the login endpoint', async () => {
      // First probe: reachable, but login fails → result cached.
      mockClient.get.mockResolvedValueOnce({ data: {} });
      mockClient.post.mockRejectedValueOnce({
        response: { status: 400, data: { ERROR: { message: 'locked out' } } },
      });
      await svc.healthCheck();
      jest.clearAllMocks();

      // Second probe within the TTL: reachable again, but login is NOT retried.
      mockClient.get.mockResolvedValueOnce({ data: {} });
      const res = await svc.healthCheck();
      expect(res).toMatchObject({ authenticated: false, error: 'locked out' });
      expect(mockClient.post).not.toHaveBeenCalled();
    });

    it('reuses a live session for the login probe without re-connecting', async () => {
      // First establish a session via a normal call.
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
      await svc.listWorkspaces();
      jest.clearAllMocks();

      // healthCheck should now only hit libraries (reachability), not connect again.
      mockClient.get.mockResolvedValueOnce({ data: {} });
      const res = await svc.healthCheck();
      expect(res).toMatchObject({ authenticated: true, reachable: true });
      expect(mockClient.post).not.toHaveBeenCalled();
    });
  });

  describe('request interceptor', () => {
    it('attaches Cookie and X-DM-DST headers once a session exists', async () => {
      mockClient.post.mockResolvedValueOnce(connectResponse);
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
      await svc.listWorkspaces(); // establishes the session

      const interceptor = mockClient.interceptors.request.use.mock.calls[0][0] as (c: {
        headers: Record<string, string>;
      }) => { headers: Record<string, string> };

      const cfg = interceptor({ headers: {} });
      expect(cfg.headers['Cookie']).toBe('X-DM-DST=dst-abc-123; X-DM-CSRF-TOKEN=csrf-xyz-789');
      expect(cfg.headers['X-DM-DST']).toBe('dst-abc-123');
    });

    // #326 item 6: base64-like values end in "=" padding.
    it('keeps cookie values that contain "="', async () => {
      mockClient.post.mockResolvedValueOnce({
        headers: { 'set-cookie': ['X-DM-DST=dst==; Path=/', 'X-DM-CSRF-TOKEN=a=b=; Path=/'] },
      });
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
      await svc.listWorkspaces();
      const cfg = lastInterceptor()({ headers: {} });
      expect(cfg.headers['X-DM-DST']).toBe('dst==');
      expect(cfg.headers['X-DM-CSRF-TOKEN']).toBe('a=b=');
    });
  });
});

/** The interceptor the most recently constructed client registered. */
function lastInterceptor() {
  const calls = mockClient.interceptors.request.use.mock.calls;
  return calls[calls.length - 1][0] as (c: { headers: Record<string, string> }) => {
    headers: Record<string, string>;
  };
}

const userConnectResponse = (userId = 'GORTS01') => ({
  ...connectResponse,
  data: { data: { USER_ID: userId, SESSION_DURATION: 480 } },
});

describe('EdocsService — per-user sessions', () => {
  let service: EdocsService;
  beforeEach(() => {
    mockConfig.edocs.stubMode = false;
    service = new EdocsService();
  });

  const userClient = (sub: string, token = `id-${sub}`) =>
    service.forUser({
      sub,
      email: `${sub}@flevoland.nl`,
      getIdToken: jest.fn().mockResolvedValue(token),
    });

  it('connects a person with X-DM-AUTH and no password', async () => {
    mockClient.post.mockResolvedValueOnce(userConnectResponse());
    mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
    const user = userClient('a', 'id-token-a');
    await user.listWorkspaces();
    const [path, body, opts] = mockClient.post.mock.calls[0];
    expect(path).toBe('connect');
    expect(body.data).toMatchObject({ library: 'DOCUVITT', timezone: 'Europe/Amsterdam' });
    expect(body.data).not.toHaveProperty('userid');
    expect(body.data).not.toHaveProperty('password');
    expect(opts).toMatchObject({
      headers: { 'X-DM-AUTH': 'id-token-a' },
      params: { library: 'DOCUVITT' },
    });
    expect(user.actingAs).toBe('user');
  });

  // #338: eDOCS lets an account record only itself as author, so a person's own
  // write names them -- never the service account.
  describe('author of a person’s own write', () => {
    const uploadedProfile = (): Record<string, unknown> => {
      const call = mockFormAppend.mock.calls.find((c) => c[0] === 'data');
      return JSON.parse(call![1] as string) as Record<string, unknown>;
    };
    const uploaded = { data: { data: { list: [{ id: 'doc-p', DOCNUM: '9' }] } } };

    it('names the person as AUTHOR_ID and TYPIST_ID of an upload', async () => {
      mockClient.post.mockResolvedValueOnce(userConnectResponse('GORTS01'));
      mockClient.post.mockResolvedValueOnce(uploaded);
      await userClient('a').uploadDocument(null, 'p.pdf', 'YmFzZTY0', {
        docName: 'Mine',
        department: 'IVR',
      });
      expect(uploadedProfile()).toMatchObject({ AUTHOR_ID: 'GORTS01', TYPIST_ID: 'GORTS01' });
    });

    it('names the person as author of a workspace they create', async () => {
      mockClient.post
        .mockResolvedValueOnce(userConnectResponse('GORTS01'))
        .mockResolvedValueOnce(noCaseFolder)
        .mockResolvedValueOnce({ data: { data: { id: 'ws-p' } } });
      mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
      await userClient('a').ensureWorkspace('P-1', 'Mine');
      const createBody = mockClient.post.mock.calls[2][1].data;
      expect(createBody).toMatchObject({ AUTHOR_ID: 'GORTS01', TYPIST_ID: 'GORTS01' });
    });

    it('leaves the author to eDOCS when connect named no USER_ID', async () => {
      mockClient.post.mockResolvedValueOnce({ ...connectResponse, data: { data: {} } });
      mockClient.post.mockResolvedValueOnce(uploaded);
      await userClient('a').uploadDocument(null, 'p.pdf', 'YmFzZTY0', {
        docName: 'Mine',
        department: 'IVR',
      });
      expect(uploadedProfile()).not.toHaveProperty('AUTHOR_ID');
      expect(uploadedProfile()).not.toHaveProperty('TYPIST_ID');
    });
  });

  // #326 item 2: the bound applies to people; the service session is never evicted.
  it('keeps the service session however many people connect', async () => {
    const store = new EdocsSessionStore(2);
    const svcClient = new EdocsService({ kind: 'service' }, store);
    mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });
    mockClient.post.mockResolvedValueOnce(connectResponse);
    await svcClient.listWorkspaces();
    for (const sub of ['a', 'b', 'c']) {
      mockClient.post.mockResolvedValueOnce(userConnectResponse(sub.toUpperCase()));
      await svcClient
        .forUser({ sub, getIdToken: jest.fn().mockResolvedValue('t') })
        .listWorkspaces();
    }
    await svcClient.listWorkspaces();
    expect(mockClient.post).toHaveBeenCalledTimes(4); // service once, three people once
  });

  it('evicts the least recently used person, not the first one connected', async () => {
    const store = new EdocsSessionStore(2);
    const base = new EdocsService({ kind: 'service' }, store);
    const person = (sub: string) =>
      base.forUser({ sub, getIdToken: jest.fn().mockResolvedValue('t') });
    mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });
    mockClient.post.mockResolvedValue(userConnectResponse());
    await person('a').listWorkspaces();
    await person('b').listWorkspaces();
    await person('a').listWorkspaces(); // a used again
    await person('c').listWorkspaces(); // evicts b
    await person('a').listWorkspaces(); // still connected
    expect(mockClient.post).toHaveBeenCalledTimes(3);
  });

  // #326 item 3: two first requests at once open one eDOCS session, not two.
  it('opens one session for concurrent first requests of one person', async () => {
    let release: (v: unknown) => void = () => undefined;
    mockClient.post.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });
    const both = Promise.all([userClient('a').listWorkspaces(), userClient('a').listWorkspaces()]);
    await new Promise((r) => setImmediate(r));
    release(userConnectResponse());
    await both;
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.get).toHaveBeenCalledTimes(2);
  });

  // #326 item 4: a dashboard that polls status must not open a new eDOCS
  // connect for a person on every load while that person cannot connect.
  it('remembers a failed person probe for a while instead of reconnecting', async () => {
    mockClient.post.mockRejectedValue(
      Object.assign(new Error('HTTP 401'), {
        response: { status: 401, data: { ERROR: { message: 'Access not allowed' } } },
      })
    );
    const first = await userClient('a').probeUser();
    const second = await userClient('a').probeUser();
    expect(first).toEqual({ authenticated: false, error: 'Access not allowed' });
    expect(second).toEqual(first);
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });

  it('records the eDOCS USER_ID for the person’s e-mail', async () => {
    mockClient.post.mockResolvedValueOnce(userConnectResponse('GORTS01'));
    mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
    await userClient('steven.gort').listWorkspaces();
    expect(lookupEdocsUserId('steven.gort@flevoland.nl')).toBe('GORTS01');
  });

  it('keeps the service session and a person’s session apart', async () => {
    mockClient.post.mockResolvedValueOnce(connectResponse); // service
    mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });
    await service.listWorkspaces();
    const user = userClient('a');
    mockClient.post.mockResolvedValueOnce({
      ...userConnectResponse(),
      headers: { 'set-cookie': ['X-DM-DST=dst-user-a; Path=/'] },
    });
    await user.listWorkspaces();
    expect(mockClient.post).toHaveBeenCalledTimes(2); // each principal connected once
    expect(lastInterceptor()({ headers: {} }).headers['X-DM-DST']).toBe('dst-user-a');
  });

  it('never sends user A’s cookies on user B’s request (Review Focus 3)', async () => {
    mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });
    const a = userClient('a');
    mockClient.post.mockResolvedValueOnce({
      ...userConnectResponse('A'),
      headers: { 'set-cookie': ['X-DM-DST=dst-a; Path=/'] },
    });
    await a.listWorkspaces();
    const interceptorA = lastInterceptor();
    const b = userClient('b');
    mockClient.post.mockResolvedValueOnce({
      ...userConnectResponse('B'),
      headers: { 'set-cookie': ['X-DM-DST=dst-b; Path=/'] },
    });
    await b.listWorkspaces();
    const interceptorB = lastInterceptor();
    expect(interceptorA({ headers: {} }).headers['X-DM-DST']).toBe('dst-a');
    expect(interceptorB({ headers: {} }).headers['X-DM-DST']).toBe('dst-b');
  });

  it('a derived client for the same person reuses that person’s session', async () => {
    mockClient.get.mockResolvedValue({ data: { data: { list: [] } } });
    mockClient.post.mockResolvedValueOnce(userConnectResponse());
    await userClient('a').listWorkspaces();
    await userClient('a').listWorkspaces();
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });

  it('sends the CSRF token as a header as well as a cookie', async () => {
    mockClient.post.mockResolvedValueOnce(userConnectResponse());
    mockClient.get.mockResolvedValueOnce({ data: { data: { list: [] } } });
    await userClient('a').listWorkspaces();
    const headers = lastInterceptor()({ headers: {} }).headers;
    expect(headers['X-DM-CSRF-TOKEN']).toBe('csrf-xyz-789');
    expect(headers['Cookie']).toContain('X-DM-CSRF-TOKEN=csrf-xyz-789');
  });

  it('on a 401 it reconnects with a forced-fresh ID token, then retries', async () => {
    const getIdToken = jest.fn().mockResolvedValue('id-a');
    const user = service.forUser({ sub: 'a', getIdToken });
    mockClient.post.mockResolvedValue(userConnectResponse());
    mockClient.get
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ data: { data: { list: [{ id: 'w' }] } } });
    await expect(user.listWorkspaces()).resolves.toEqual([{ id: 'w' }]);
    expect(getIdToken).toHaveBeenNthCalledWith(1, {});
    expect(getIdToken).toHaveBeenNthCalledWith(2, { forceRefresh: true });
  });

  it('eDOCS refusing a person’s token is an EdocsAccessDeniedError', async () => {
    mockClient.post.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { ERROR: { rapi_code: 13, rapi_details: ['Access not allowed'] } },
      },
    });
    await expect(userClient('a').listWorkspaces()).rejects.toBeInstanceOf(EdocsAccessDeniedError);
  });

  it('a 403 on a person’s call is a refusal, not an expired session: no refresh, no reconnect', async () => {
    const getIdToken = jest.fn().mockResolvedValue('id-a');
    const user = service.forUser({ sub: 'a', getIdToken });
    mockClient.post.mockResolvedValueOnce(userConnectResponse());
    mockClient.get.mockRejectedValueOnce({
      response: { status: 403, data: { ERROR: { message: 'Geen rechten op dit document' } } },
    });
    await expect(user.getDocumentProfile('42')).rejects.toBeInstanceOf(EdocsAccessDeniedError);
    expect(getIdToken).toHaveBeenCalledTimes(1);
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });

  it('a 401 that persists after the forced refresh is a refusal, not a 502', async () => {
    const user = service.forUser({ sub: 'a', getIdToken: jest.fn().mockResolvedValue('id-a') });
    mockClient.post.mockResolvedValue(userConnectResponse());
    mockClient.get.mockRejectedValue({ response: { status: 401 } });
    await expect(user.listWorkspaces()).rejects.toBeInstanceOf(EdocsAccessDeniedError);
  });

  it('a 5xx on a person’s connect is an upstream failure, not an access decision', async () => {
    const err = { response: { status: 503, data: 'Service Unavailable' } };
    mockClient.post.mockRejectedValueOnce(err);
    const user = userClient('a');
    await expect(user.listWorkspaces()).rejects.toBe(err);
  });

  it('the service account still reconnects on a 403 (its session expiry signal)', async () => {
    mockClient.post.mockResolvedValue(connectResponse);
    mockClient.get
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockResolvedValueOnce({ data: { data: { list: [] } } });
    await expect(service.listWorkspaces()).resolves.toEqual([]);
    expect(mockClient.post).toHaveBeenCalledTimes(2);
  });

  it('a revoked session ends in ReauthRequiredError, not an upstream error (Review Focus 2)', async () => {
    const getIdToken = jest
      .fn()
      .mockResolvedValueOnce('id-cached')
      .mockRejectedValueOnce(new ReauthRequiredError());
    const user = service.forUser({ sub: 'a', getIdToken });
    mockClient.post.mockResolvedValueOnce(userConnectResponse());
    mockClient.get.mockRejectedValueOnce({ response: { status: 401 } });
    await expect(user.listWorkspaces()).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it('passes a missing token straight through', async () => {
    const user = service.forUser({
      sub: 'a',
      getIdToken: jest.fn().mockRejectedValue(new UserTokenUnavailableError()),
    });
    await expect(user.listWorkspaces()).rejects.toBeInstanceOf(UserTokenUnavailableError);
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('probeUser reports the person’s eDOCS user, or why not', async () => {
    mockClient.post.mockResolvedValueOnce(userConnectResponse('GORTS01'));
    await expect(userClient('a').probeUser()).resolves.toEqual({
      authenticated: true,
      edocsUserId: 'GORTS01',
    });
    mockClient.post.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { ERROR: { message: '', rapi_details: ['Access not allowed'] } },
      },
    });
    await expect(userClient('z').probeUser()).resolves.toEqual({
      authenticated: false,
      error: 'Access not allowed',
    });
  });

  it('forService returns a service client; the default instance is the service', () => {
    expect(service.actingAs).toBe('service');
    expect(userClient('a').forService().actingAs).toBe('service');
  });
});

describe('EdocsService — ensureCaseFolder, live', () => {
  it('uses the folder eDOCS has, and creates nothing when it has none', async () => {
    mockConfig.edocs.stubMode = false;
    const svc = new EdocsService();
    const structuur = { mappen: [], sjablonen: [] };
    const find = jest.spyOn(svc, 'findWorkspace');
    find.mockResolvedValueOnce({ workspaceId: '77', workspaceName: 'P-1 Weg' });
    expect(await svc.ensureCaseFolder('P-1', 'Weg', structuur)).toEqual({
      workspaceId: '77',
      workspaceName: 'P-1 Weg',
      created: false,
      gesimuleerd: false,
    });
    find.mockResolvedValueOnce(null);
    expect(await svc.ensureCaseFolder('P-1', 'Weg', structuur)).toBeNull();
    expect(mockClient.post).not.toHaveBeenCalled();
  });
});

/** What the case-folder tests read from a request body. */
type FolderBody = { DOCNAME: string; _restapi: { form_name: string } } & Array<{ id: string }>;

describe('EdocsService — creating a case folder', () => {
  // root ─ 10 ─ 10-010
  //      └ 11
  const structuur = {
    mappen: [
      { id: 'r', parent: null, code: '', naam: '' },
      { id: 'a', parent: 'r', code: '10', naam: 'Projectmanagement' },
      { id: 'b', parent: 'r', code: '11', naam: 'Projectplan' },
      { id: 'c', parent: 'a', code: '10-010', naam: 'Notulen' },
    ],
    sjablonen: [],
  };
  let svc: EdocsService;
  let gemaakt: Array<[string, string, string]>;
  let geplaatst: Array<[string, string]>;
  let volgende: number;
  const weigering = { data: { data: { error_list: [{ message: 'niet gemachtigd' }] } } };

  beforeEach(() => {
    mockConfig.edocs.stubMode = false;
    mockConfig.edocs.caseFolderCreateEnabled = true;
    svc = new EdocsService();
    jest.spyOn(svc, 'findWorkspace').mockResolvedValue(null);
    gemaakt = [];
    geplaatst = [];
    volgende = 100;
    mockClient.post.mockImplementation(async (url: string, body: { data: FolderBody }) => {
      if (url === 'connect') return connectResponse;
      if (url === 'folders') {
        const id = String(volgende++);
        gemaakt.push([id, body.data.DOCNAME, body.data._restapi.form_name]);
        return { data: { data: { id } } };
      }
      geplaatst.push([url.split('/')[1], body.data[0].id]);
      return { data: {} };
    });
  });
  afterEach(() => {
    mockConfig.edocs.caseFolderCreateEnabled = false;
  });

  it('makes the case folder, tells its number, then makes and places the subfolders, parents first', async () => {
    const volgorde: string[] = [];
    const onRoot = jest.fn(async (id: string) => {
      volgorde.push(`root ${id} na ${gemaakt.length} map`);
    });
    expect(await svc.ensureCaseFolder('P-1', 'Weg', structuur, { onRoot })).toEqual({
      workspaceId: '100',
      workspaceName: 'P-1 Weg',
      created: true,
      gesimuleerd: false,
    });
    expect(volgorde).toEqual(['root 100 na 1 map']);
    expect(gemaakt).toEqual([
      ['100', 'P-1 Weg', 'ZAAKMAP_DOSSIER'],
      ['101', 'P-1-10 Projectmanagement', 'ZAAKMAP_STANDAARD'],
      ['102', 'P-1-11 Projectplan', 'ZAAKMAP_STANDAARD'],
      ['103', 'P-1-10-010 Notulen', 'ZAAKMAP_SUBZAAKMAP'],
    ]);
    expect(geplaatst).toEqual([
      ['101', '100'],
      ['102', '100'],
      ['103', '101'],
    ]);
    const profiel = mockClient.post.mock.calls.find(([url]) => url === 'folders')![1].data;
    expect(profiel).toMatchObject({
      APP_ID: 'FOLDER',
      UV_AFD_NAAM: 'B29 INFRA PROJ',
      BEVEILIGING_ID: 'ALLE AFDELINGEN',
      AUTHOR_ID: 'svc-user',
    });
  });

  it('makes nothing when eDOCS has the case folder or when creating is off', async () => {
    (svc.findWorkspace as jest.Mock).mockResolvedValueOnce({
      workspaceId: '7',
      workspaceName: 'x',
    });
    expect(await svc.ensureCaseFolder('P-1', 'Weg', structuur)).toMatchObject({ created: false });
    mockConfig.edocs.caseFolderCreateEnabled = false;
    expect(await svc.ensureCaseFolder('P-1', 'Weg', structuur)).toBeNull();
    expect(gemaakt).toEqual([]);
  });

  it('refuses a project number the search could not find it by again', async () => {
    await expect(svc.ensureCaseFolder('P 1', 'Weg', structuur)).rejects.toThrow(
      'Projectnummer P 1 kan in eDOCS niet worden teruggevonden.'
    );
    expect(gemaakt).toEqual([]);
  });

  it('passes a refused case folder on as it is: there is nothing to continue', async () => {
    mockClient.post.mockImplementation(async (url: string) =>
      url === 'connect' ? connectResponse : weigering
    );
    await expect(svc.ensureCaseFolder('P-1', 'Weg', structuur)).rejects.toThrow(
      'eDOCS refused to create folder P-1 Weg: niet gemachtigd'
    );
  });

  it('says how far it got when a subfolder is refused or comes back without a number', async () => {
    const standaard = mockClient.post.getMockImplementation()!;
    mockClient.post.mockImplementation(async (url: string, body: { data: FolderBody }) =>
      url === 'folders/102/references' ? weigering : standaard(url, body)
    );
    const fout = await svc.ensureCaseFolder('P-1', 'Weg', structuur).catch((e) => e);
    expect(fout).toBeInstanceOf(EdocsCaseFolderIncompleteError);
    expect(fout).toMatchObject({ rootId: '100', gemaakt: 1, totaal: 3 });
    expect(fout.message).toBe('eDOCS refused to put folder 102 in 100: niet gemachtigd');

    mockClient.post.mockImplementation(async (url: string, body: { data: FolderBody }) =>
      url === 'folders' && body.data.DOCNAME.startsWith('P-1-11')
        ? { data: { data: {} } }
        : standaard(url, body)
    );
    const zonderNummer = await svc.ensureCaseFolder('P-1', 'Weg', structuur).catch((e) => e);
    expect(zonderNummer.message).toBe(
      'eDOCS created folder P-1-11 Projectplan without returning its number.'
    );
    const vreemd = await svc
      .ensureCaseFolder('P-1', 'Weg', structuur, { rootId: '9' })
      .catch((e) => e);
    expect(vreemd).toMatchObject({ rootId: '9', gemaakt: 0 });
  });

  it('goes on in a case folder stopped halfway, using the subfolders that are there by code', async () => {
    mockClient.get.mockImplementation(async (url: string) => ({
      data: {
        data: {
          list:
            url === 'folders/9'
              ? [
                  { id: '50', type: 'folders', DOCNAME: 'P-1-10 Andere naam' },
                  { id: '51', type: 'documents', DOCNAME: 'P-1-11 Projectplan' },
                  { id: '52', type: 'folders', DOCNAME: 'P-1-100 Iets anders' },
                ]
              : [],
        },
      },
    }));
    const onRoot = jest.fn();
    expect(
      await svc.ensureCaseFolder('P-1', 'Weg', structuur, { rootId: '9', onRoot })
    ).toMatchObject({
      workspaceId: '9',
      created: true,
    });
    expect(svc.findWorkspace).not.toHaveBeenCalled();
    expect(onRoot).not.toHaveBeenCalled();
    expect(gemaakt.map(([, naam]) => naam)).toEqual(['P-1-11 Projectplan', 'P-1-10-010 Notulen']);
    expect(geplaatst).toEqual([
      ['100', '9'],
      ['101', '50'],
    ]);
  });

  it('makes only the case folder for a structure without a root, and works without onRoot', async () => {
    const zonderRoot = {
      mappen: [{ id: 'a', parent: 'x', code: '10', naam: 'Los' }],
      sjablonen: [],
    };
    expect(await svc.ensureCaseFolder('P-1', 'Weg', zonderRoot)).toMatchObject({
      workspaceId: '100',
    });
    expect(gemaakt).toHaveLength(1);
  });
});

describe('EdocsService — per-user sessions, stub mode', () => {
  it('a person gets a stub session and the STUB-USER id without any network call', async () => {
    mockConfig.edocs.stubMode = true;
    const user = new EdocsService().forUser({ sub: 'a', getIdToken: jest.fn() });
    await expect(user.probeUser()).resolves.toEqual({
      authenticated: true,
      edocsUserId: 'STUB-USER',
    });
    expect(mockClient.post).not.toHaveBeenCalled();
  });
});

describe('attributedDocName', () => {
  it('appends "namens <naam> (<e-mail>)" to the title', () => {
    expect(
      attributedDocName('RIP-1 — Intake Report', {
        email: 'steven.gort@flevoland.nl',
        name: 'Steven Gort',
      })
    ).toBe('RIP-1 — Intake Report — namens Steven Gort (steven.gort@flevoland.nl)');
  });

  it('appends only the e-mail when there is no name', () => {
    expect(attributedDocName('Doc', { email: 'a@flevoland.nl' })).toBe(
      'Doc — namens a@flevoland.nl'
    );
  });

  it('leaves the title alone without an author, or with an empty e-mail', () => {
    expect(attributedDocName('Doc', undefined)).toBe('Doc');
    expect(attributedDocName('Doc', { email: '  ' })).toBe('Doc');
  });

  it('shortens the title, never the attribution, to stay within 254 characters', () => {
    const result = attributedDocName('t'.repeat(300), { email: 'a@b.nl', name: 'An Example' });
    expect(result).toHaveLength(254);
    expect(result.endsWith(' — namens An Example (a@b.nl)')).toBe(true);
  });

  it('cuts an attribution that alone is longer than 254 characters', () => {
    expect(attributedDocName('Doc', { email: 'a@b.nl', name: 'x'.repeat(400) })).toHaveLength(254);
  });
});
