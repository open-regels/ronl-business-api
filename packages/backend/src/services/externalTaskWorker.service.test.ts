/**
 * Unit tests for ExternalTaskWorker — the Operaton external-task worker that
 * drives eDOCS from BPMN. The rip-edocs-workspace / rip-edocs-document topics
 * call edocsService, so this is a core part of the stub->live path.
 *
 * axios and edocsService are mocked. Private handlers are exercised via a typed
 * internals view so mapping/validation/rendering can be asserted precisely.
 */

jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('@services/edocs.service', () => ({
  EdocsCaseFolderIncompleteError: class extends Error {
    constructor(
      readonly rootId: string,
      readonly gemaakt: number,
      readonly totaal: number,
      message: string
    ) {
      super(message);
    }
  },
  edocsService: {
    ensureWorkspace: jest.fn(),
    ensureCaseFolder: jest.fn(),
    findFolder: jest.fn(),
    uploadDocument: jest.fn(),
  },
}));
jest.mock('@/infra-zaakmap/zaakmap.db', () => ({
  leesProject: jest.fn(),
  legProjectResultaatVast: jest.fn(),
}));
jest.mock('@services/operaton.service', () => ({
  operatonService: { getDeployedTemplate: jest.fn() },
}));
const mockOperatonConfig: { baseUrl: string; username?: string; password?: string } = {
  baseUrl: 'http://operaton/engine-rest',
};
jest.mock('@utils/config', () => ({ config: { operaton: mockOperatonConfig } }));
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import axios from 'axios';
import { ExternalTaskWorker } from './externalTaskWorker.service';
import { EdocsCaseFolderIncompleteError, edocsService } from '@services/edocs.service';
import { operatonService } from '@services/operaton.service';
import * as zaakmapDb from '@/infra-zaakmap/zaakmap.db';

const mockPost = (axios as unknown as { post: jest.Mock }).post;
const mockEnsure = (edocsService as unknown as { ensureWorkspace: jest.Mock }).ensureWorkspace;
const mockUpload = (edocsService as unknown as { uploadDocument: jest.Mock }).uploadDocument;
const mockGetDeployedTemplate = (operatonService as unknown as { getDeployedTemplate: jest.Mock })
  .getDeployedTemplate;

type Var = { value: unknown; type: string };
type Vars = Record<string, Var>;
type Task = { id: string; topicName: string; processInstanceId: string; variables: Vars };

type WorkerInternals = {
  running: boolean;
  poll(): Promise<void>;
  fetchAndLock(): Promise<Task[]>;
  handleTask(task: Task): Promise<void>;
  handleEnsureWorkspace(task: Task): Promise<Vars>;
  handleProjectmap(task: Task): Promise<Vars>;
  handleCreateRelaticsWorkspace(task: Task): Vars;
  handleUploadDocument(task: Task): Promise<Vars>;
  completeTask(id: string, vars: Vars): Promise<void>;
  failTask(id: string, msg: string): Promise<void>;
  renderDocumentContent(templateId: string, variables: Vars): string;
  templateIdToLabel(id: string): string;
};

const internals = (w: ExternalTaskWorker) => w as unknown as WorkerInternals;

/** Wrap plain values into Operaton's { value, type } variable envelope. */
const vars = (obj: Record<string, unknown>): Vars =>
  Object.fromEntries(Object.entries(obj).map(([k, value]) => [k, { value, type: 'String' }]));

const task = (topicName: string, variables: Record<string, unknown>): Task => ({
  id: 't-1',
  topicName,
  processInstanceId: 'pi-1',
  variables: vars(variables),
});

beforeEach(() => jest.clearAllMocks());

describe('handleEnsureWorkspace', () => {
  it('calls edocsService and maps the result into Operaton variables', async () => {
    mockEnsure.mockResolvedValue({
      workspaceId: 'ws-1',
      workspaceName: 'P-1 — Proj',
      created: true,
    });
    const out = await internals(new ExternalTaskWorker()).handleEnsureWorkspace(
      task('rip-edocs-workspace', { projectNumber: 'P-1', projectName: 'Proj' })
    );
    expect(mockEnsure).toHaveBeenCalledWith('P-1', 'Proj');
    expect(out).toEqual({
      edocsWorkspaceId: { value: 'ws-1', type: 'String' },
      edocsWorkspaceName: { value: 'P-1 — Proj', type: 'String' },
      edocsWorkspaceCreated: { value: true, type: 'Boolean' },
    });
  });

  it('throws when projectNumber/projectName are missing', async () => {
    await expect(
      internals(new ExternalTaskWorker()).handleEnsureWorkspace(task('rip-edocs-workspace', {}))
    ).rejects.toThrow(/missing required variables/);
    expect(mockEnsure).not.toHaveBeenCalled();
  });
});

describe('handleProjectmap with a case folder chosen at the start', () => {
  const db = zaakmapDb as jest.Mocked<typeof zaakmapDb>;
  const edocs = edocsService as unknown as { ensureCaseFolder: jest.Mock; findFolder: jest.Mock };
  const structuur = {
    mappen: [
      { id: 'root', parent: null, code: '', naam: '' },
      { id: 'a', parent: 'root', code: '11', naam: 'Projectplan' },
    ],
    sjablonen: [],
  };
  const project = (deel: object) =>
    db.leesProject.mockResolvedValue({
      projectNummer: 'P-1',
      keuze: 'sjabloon',
      sjabloonVersie: 1,
      structuur,
      bestaandId: null,
      edocsMapId: null,
      status: 'gekozen',
      melding: null,
      createdAt: '',
      updatedAt: '',
      ...deel,
    });
  const bestaand = { keuze: 'bestaand', structuur: null, sjabloonVersie: null, bestaandId: '77' };
  const run = (variables: Record<string, unknown> = {}) =>
    internals(new ExternalTaskWorker()).handleProjectmap(
      task('rip-edocs-projectmap', {
        projectNumber: 'P-1',
        projectName: 'Weg',
        zaakmapKeuze: 'sjabloon',
        municipality: 'flevoland',
        ...variables,
      })
    );
  const vastgelegd = () => db.legProjectResultaatVast.mock.calls.at(-1);

  beforeEach(() => {
    db.legProjectResultaatVast.mockResolvedValue(undefined);
    edocs.findFolder.mockResolvedValue(null);
  });

  it('links the existing folder, also when its name cannot be read', async () => {
    project(bestaand);
    edocs.findFolder.mockResolvedValueOnce({ id: '77', name: 'P-1 Weg' });
    expect(await run()).toEqual({
      edocsWorkspaceId: { value: '77', type: 'String' },
      edocsWorkspaceName: { value: 'P-1 Weg', type: 'String' },
      edocsWorkspaceCreated: { value: false, type: 'Boolean' },
    });
    expect(db.leesProject).toHaveBeenCalledWith('flevoland', 'P-1');
    expect(vastgelegd()).toEqual([
      'flevoland',
      'P-1',
      { edocsMapId: '77', status: 'gekoppeld', melding: null },
    ]);
    edocs.findFolder.mockRejectedValueOnce(new Error('eDOCS down'));
    expect((await run()).edocsWorkspaceName.value).toBe('77');
    expect(mockEnsure).not.toHaveBeenCalled();
    expect(edocs.ensureCaseFolder).not.toHaveBeenCalled();
  });

  it('keeps the folder and status a project already has', async () => {
    project({ edocsMapId: '88', status: 'gevonden' });
    expect((await run()).edocsWorkspaceId.value).toBe('88');
    expect(vastgelegd()?.[2]).toMatchObject({ edocsMapId: '88', status: 'gevonden' });
  });

  it('records a folder that eDOCS has', async () => {
    project({});
    edocs.ensureCaseFolder.mockResolvedValue({
      workspaceId: '99',
      workspaceName: 'P-1 Weg',
      created: false,
      gesimuleerd: false,
    });
    expect((await run()).edocsWorkspaceId.value).toBe('99');
    expect(edocs.ensureCaseFolder).toHaveBeenCalledWith('P-1', 'Weg', structuur, {
      rootId: null,
      onRoot: expect.any(Function),
    });
    expect(vastgelegd()?.[2]).toEqual({ edocsMapId: '99', status: 'gevonden', melding: null });
  });

  it('says so when the folder is simulated, counting the folders under the root', async () => {
    project({});
    edocs.ensureCaseFolder.mockResolvedValue({
      workspaceId: 'stub-ws-P-1',
      workspaceName: 'P-1 Weg',
      created: true,
      gesimuleerd: true,
    });
    expect((await run()).edocsWorkspaceCreated.value).toBe(true);
    expect(vastgelegd()?.[2]).toEqual({
      edocsMapId: 'stub-ws-P-1',
      status: 'aangemaakt',
      melding: 'Gesimuleerd: 1 mappen, niet in eDOCS aangemaakt.',
    });
  });

  it.each([
    [
      'eDOCS has none',
      () => edocs.ensureCaseFolder.mockResolvedValue(null),
      /Geen zaakmap gevonden/,
    ],
    [
      'the search fails',
      () => edocs.ensureCaseFolder.mockRejectedValue(new Error('500')),
      /mislukt: 500/,
    ],
    ['it fails oddly', () => edocs.ensureCaseFolder.mockRejectedValue('weg'), /mislukt: weg/],
    ['no structure was kept', () => project({ structuur: null }), /geen mapstructuur/],
  ])('goes on without a folder when %s', async (_wat, zet, melding) => {
    project({});
    zet();
    const uit = await run();
    expect(uit.edocsWorkspaceId.value).toBe('');
    expect(uit.edocsWorkspaceError.value).toMatch(melding);
    expect(vastgelegd()?.[2]).toMatchObject({ edocsMapId: null, status: 'zonder-map' });
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it('asks Operaton for more time first, and goes on when it refuses', async () => {
    project(bestaand);
    await run();
    expect(mockPost).toHaveBeenCalledWith(
      expect.stringMatching(/\/external-task\/t-1\/extendLock$/),
      expect.objectContaining({ newDuration: 600_000 }),
      expect.anything()
    );
    mockPost.mockRejectedValueOnce(new Error('lock lost'));
    expect((await run()).edocsWorkspaceId.value).toBe('77');
  });

  it('records the new case folder as soon as it exists', async () => {
    project({});
    edocs.ensureCaseFolder.mockImplementation(async (_n, _p, _s, { onRoot }) => {
      await onRoot('55');
      return { workspaceId: '55', workspaceName: 'P-1 Weg', created: true, gesimuleerd: false };
    });
    expect((await run()).edocsWorkspaceCreated.value).toBe(true);
    expect(db.legProjectResultaatVast.mock.calls.map((c) => c[2])).toEqual([
      { edocsMapId: '55', status: 'aanmaken', melding: 'De zaakmap wordt aangemaakt.' },
      { edocsMapId: '55', status: 'aangemaakt', melding: null },
    ]);
  });

  it('uses a case folder stopped halfway, and continues it on the next run', async () => {
    project({});
    edocs.ensureCaseFolder.mockRejectedValue(
      new EdocsCaseFolderIncompleteError('55', 12, 60, 'eDOCS refused to put folder 70 in 55')
    );
    const uit = await run();
    expect(uit.edocsWorkspaceId.value).toBe('55');
    expect(uit.edocsWorkspaceName.value).toBe('P-1 Weg');
    expect(vastgelegd()?.[2]).toEqual({
      edocsMapId: '55',
      status: 'aanmaken',
      melding:
        'Zaakmap 55 is half aangemaakt (12 van 60 mappen): eDOCS refused to put folder 70 in 55',
    });

    project({ edocsMapId: '55', status: 'aanmaken' });
    edocs.ensureCaseFolder.mockResolvedValue({
      workspaceId: '55',
      workspaceName: 'P-1 Weg',
      created: true,
      gesimuleerd: false,
    });
    await run();
    expect(edocs.ensureCaseFolder).toHaveBeenLastCalledWith('P-1', 'Weg', structuur, {
      rootId: '55',
      onRoot: expect.any(Function),
    });
    expect(edocs.findFolder).not.toHaveBeenCalled();
    expect(vastgelegd()?.[2]).toMatchObject({ status: 'aangemaakt' });
  });

  it('still completes when the outcome or the choice cannot be read or recorded', async () => {
    project(bestaand);
    db.legProjectResultaatVast.mockRejectedValueOnce(new Error('db'));
    expect((await run()).edocsWorkspaceId.value).toBe('77');
    db.legProjectResultaatVast.mockRejectedValueOnce('db');
    expect((await run()).edocsWorkspaceId.value).toBe('77');
    db.leesProject.mockRejectedValueOnce(new Error('db weg'));
    const uit = await run();
    expect(uit.edocsWorkspaceId.value).toBe('');
    expect(uit.edocsWorkspaceError.value).toMatch(/db weg/);
  });

  it('works as before for a start without a choice, a tenant or a record', async () => {
    mockEnsure.mockResolvedValue({ workspaceId: 'ws', workspaceName: 'x', created: false });
    await run({ zaakmapKeuze: undefined });
    await run({ municipality: undefined });
    expect(db.leesProject).not.toHaveBeenCalled();
    db.leesProject.mockResolvedValueOnce(null);
    expect((await run({ projectName: undefined })).edocsWorkspaceId.value).toBe('ws');
    expect(mockEnsure).toHaveBeenCalledTimes(3);
    expect(db.legProjectResultaatVast).not.toHaveBeenCalled();
  });
});

describe('handleProjectmap (R2.1 Aanmaken projectmap eDOCS)', () => {
  const run = (variables: Record<string, unknown>) =>
    internals(new ExternalTaskWorker()).handleProjectmap(task('rip-edocs-projectmap', variables));

  it('records the workspace eDOCS finds or creates', async () => {
    mockEnsure.mockResolvedValue({
      workspaceId: 3349682,
      workspaceName: 'P-1 — Proj',
      created: false,
    });
    expect(await run({ projectNumber: 'P-1', projectName: 'Proj' })).toEqual({
      edocsWorkspaceId: { value: '3349682', type: 'String' },
      edocsWorkspaceName: { value: 'P-1 — Proj', type: 'String' },
      edocsWorkspaceCreated: { value: false, type: 'Boolean' },
    });
  });

  it('completes without a workspace when the search fails, recording why', async () => {
    mockEnsure.mockRejectedValue(new Error('Request failed with status code 500'));
    expect(await run({ projectNumber: 'P-1', projectName: 'Proj' })).toEqual({
      edocsWorkspaceId: { value: '', type: 'String' },
      edocsWorkspaceCreated: { value: false, type: 'Boolean' },
      edocsWorkspaceError: {
        value: 'Projectmap zoeken in eDOCS mislukt: Request failed with status code 500',
        type: 'String',
      },
    });
  });

  it('says the projectmap was not found and eDOCS refused to create it', async () => {
    mockEnsure.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 500'), {
        code: 'EDOCS_WORKSPACE_CREATE_REFUSED',
        status: 500,
      })
    );
    expect((await run({ projectNumber: 'P-1' })).edocsWorkspaceError.value).toBe(
      'Geen projectmap gevonden voor P-1; eDOCS weigerde er een aan te maken (HTTP 500).'
    );
  });

  it('leaves the status out when eDOCS gave none', async () => {
    mockEnsure.mockRejectedValue(
      Object.assign(new Error('timeout'), { code: 'EDOCS_WORKSPACE_CREATE_REFUSED' })
    );
    expect((await run({ projectNumber: 'P-1' })).edocsWorkspaceError.value).toBe(
      'Geen projectmap gevonden voor P-1; eDOCS weigerde er een aan te maken.'
    );
  });

  it('records a non-Error failure as text', async () => {
    mockEnsure.mockRejectedValue('socket hang up');
    expect((await run({ projectNumber: 'P-1' })).edocsWorkspaceError.value).toBe(
      'Projectmap zoeken in eDOCS mislukt: socket hang up'
    );
  });

  it('names the project after its number when it has no name yet', async () => {
    mockEnsure.mockResolvedValue({ workspaceId: 'w', workspaceName: 'P-1', created: true });
    await run({ projectNumber: 'P-1' });
    expect(mockEnsure).toHaveBeenCalledWith('P-1', 'P-1');
  });

  it('goes on without a workspace when eDOCS returns no id, or there is no project number', async () => {
    mockEnsure.mockResolvedValue({ workspaceId: undefined, workspaceName: 'x', created: true });
    expect((await run({ projectNumber: 'P-1' })).edocsWorkspaceId.value).toBe('');
    mockEnsure.mockClear();
    expect((await run({})).edocsWorkspaceError.value).toBe('Geen projectnummer bekend.');
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it('is dispatched by handleTask and always completes the task', async () => {
    mockEnsure.mockRejectedValue(new Error('500'));
    const w = internals(new ExternalTaskWorker());
    const complete = jest.spyOn(w, 'completeTask').mockResolvedValue(undefined);
    const fail = jest.spyOn(w, 'failTask').mockResolvedValue(undefined);
    await w.handleTask(task('rip-edocs-projectmap', { projectNumber: 'P-1' }));
    expect(complete).toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });
});

describe('handleCreateRelaticsWorkspace (simulated)', () => {
  it('returns a deterministic simulated workspace flagged as simulated', () => {
    const out = internals(new ExternalTaskWorker()).handleCreateRelaticsWorkspace(
      task('rip-relatics-workspace', { projectNumber: 'RIP 2024/07', projectName: 'Gebied' })
    );
    expect(out.relaticsWorkspaceId.value).toBe('sim-relatics-RIP-2024-07');
    expect(out.relaticsWorkspaceSimulated).toEqual({ value: true, type: 'Boolean' });
  });

  it('falls back to "unknown" when projectNumber is empty', () => {
    const out = internals(new ExternalTaskWorker()).handleCreateRelaticsWorkspace(
      task('rip-relatics-workspace', {})
    );
    expect(out.relaticsWorkspaceId.value).toBe('sim-relatics-unknown');
  });
});

describe('handleUploadDocument', () => {
  const validVars = {
    edocsWorkspaceId: 'ws-1',
    projectNumber: 'P-1',
    projectName: 'Proj',
    documentTemplateId: 'rip-intake-report',
    edocsDocumentVariableName: 'intakeDoc',
    department: 'IVR',
  };

  it('renders content, uploads, and maps output under the configured variable name', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });

    const out = await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', validVars)
    );

    expect(out).toEqual({
      intakeDoc: { value: '555', type: 'String' },
      intakeDoc_docId: { value: 'd1', type: 'String' },
    });

    const [wsId, filename, contentB64, metadata] = mockUpload.mock.calls[0];
    expect(wsId).toBe('ws-1');
    expect(filename).toBe('rip-intake-report-P-1.txt');
    expect(metadata.docName).toContain('Intake Report');
    expect(metadata.department).toBe('IVR');
    const decoded = Buffer.from(contentB64, 'base64').toString('utf-8');
    expect(decoded).toContain('INTAKE REPORT (Column 2)');
  });

  it('passes the employee who acted as the author', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });
    await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', { ...validVars, edocsAuthor: 'a@flevoland.nl' })
    );
    expect(mockUpload.mock.calls[0][3].author).toEqual({ email: 'a@flevoland.nl' });
  });

  it('passes no author when the process has none', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });
    await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', validVars)
    );
    expect(mockUpload.mock.calls[0][3]).not.toHaveProperty('author');
  });

  it('defaults the output variable name to edocsDocumentId', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });
    const out = await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', { ...validVars, edocsDocumentVariableName: undefined })
    );
    expect(out.edocsDocumentId.value).toBe('555');
    expect(out.edocsDocumentId_docId.value).toBe('d1');
  });

  it('throws when workspaceId or templateId is missing', async () => {
    await expect(
      internals(new ExternalTaskWorker()).handleUploadDocument(
        task('rip-edocs-document', { edocsWorkspaceId: 'ws-1' })
      )
    ).rejects.toThrow(/missing required variables/);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('throws when department is missing', async () => {
    await expect(
      internals(new ExternalTaskWorker()).handleUploadDocument(
        task('rip-edocs-document', { ...validVars, department: undefined })
      )
    ).rejects.toThrow(/missing required variables/);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});

describe('handleUploadDocument — template-rendered documents', () => {
  /** Minimal TipTap doc: one heading block containing the given (placeholder) text. */
  const heading = (text: string) => ({
    type: 'doc' as const,
    content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text }] }],
  });

  const migratedVars = {
    edocsWorkspaceId: 'ws-1',
    projectNumber: 'FL-042',
    projectName: 'Proj',
    documentTemplateId: 'rip-pdp',
    department: 'IVR',
  };

  it('renders rip-pdp from the deployed template as Markdown', async () => {
    mockGetDeployedTemplate.mockResolvedValue({
      id: 'rip-pdp',
      bindings: [
        {
          id: 'b1',
          placeholder: '{{projectNumber}}',
          variableKey: 'projectNumber',
          source: 'process',
        },
      ],
      zones: {
        body: {
          blocks: [{ id: 'x', type: 'text', content: heading('Project {{projectNumber}}') }],
        },
      },
    });
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });

    await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', migratedVars)
    );

    expect(mockGetDeployedTemplate).toHaveBeenCalledWith('pi-1', 'rip-pdp');
    const [, filename, contentB64] = mockUpload.mock.calls[0];
    expect(filename).toBe('rip-pdp-FL-042.md');
    expect(Buffer.from(contentB64, 'base64').toString('utf8')).toContain('# Project FL-042');
  });

  it('leaves rip-intake-report on the hardcoded renderer as .txt', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });

    await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', { ...migratedVars, documentTemplateId: 'rip-intake-report' })
    );

    const [, filename, contentB64] = mockUpload.mock.calls[0];
    expect(filename).toBe('rip-intake-report-FL-042.txt');
    expect(Buffer.from(contentB64, 'base64').toString('utf8')).toContain(
      'INTAKE REPORT (Column 2)'
    );
    expect(mockGetDeployedTemplate).not.toHaveBeenCalled();
  });

  it('leaves rip-psu-report on the hardcoded renderer as .txt', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });

    await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', { ...migratedVars, documentTemplateId: 'rip-psu-report' })
    );

    const [, filename, contentB64] = mockUpload.mock.calls[0];
    expect(filename).toBe('rip-psu-report-FL-042.txt');
    expect(Buffer.from(contentB64, 'base64').toString('utf8')).toContain('PSU REPORT (Column 3)');
    expect(mockGetDeployedTemplate).not.toHaveBeenCalled();
  });

  it('flattens variables without turning a real false or 0 into an em dash', async () => {
    mockGetDeployedTemplate.mockResolvedValue({
      id: 'rip-pdp',
      bindings: [
        {
          id: 'b1',
          placeholder: '{{projectNumber}}',
          variableKey: 'projectNumber',
          source: 'process',
        },
        { id: 'b2', placeholder: '{{isUrgent}}', variableKey: 'isUrgent', source: 'process' },
        { id: 'b3', placeholder: '{{riskCount}}', variableKey: 'riskCount', source: 'process' },
      ],
      zones: {
        body: {
          blocks: [
            {
              id: 'x',
              type: 'text',
              content: heading('Project {{projectNumber}} urgent={{isUrgent}} risks={{riskCount}}'),
            },
          ],
        },
      },
    });
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });

    await internals(new ExternalTaskWorker()).handleUploadDocument(
      task('rip-edocs-document', { ...migratedVars, isUrgent: false, riskCount: 0 })
    );

    const [, , contentB64] = mockUpload.mock.calls[0];
    const content = Buffer.from(contentB64, 'base64').toString('utf8');
    expect(content).toContain('urgent=false');
    expect(content).toContain('risks=0');
  });
});

describe('renderDocumentContent', () => {
  const w = () => internals(new ExternalTaskWorker());
  const v = vars({ projectName: 'Proj', projectNumber: 'P-1', intakeDecisions: 'go' });

  it('renders the intake template', () => {
    expect(w().renderDocumentContent('rip-intake-report', v)).toContain('INTAKE REPORT (Column 2)');
  });
  it('renders the psu template', () => {
    expect(w().renderDocumentContent('rip-psu-report', v)).toContain('PSU REPORT (Column 3)');
  });
  it('renders the pdp template', () => {
    expect(w().renderDocumentContent('rip-pdp', v)).toContain('PRELIMINARY DESIGN PRINCIPLES');
  });
  it('falls back for an unknown template', () => {
    expect(w().renderDocumentContent('mystery', v)).toContain('No template renderer registered');
  });
});

describe('templateIdToLabel', () => {
  it('maps known ids and passes unknown ids through', () => {
    const w = internals(new ExternalTaskWorker());
    expect(w.templateIdToLabel('rip-psu-report')).toBe('PSU Report');
    expect(w.templateIdToLabel('custom-x')).toBe('custom-x');
  });
});

describe('fetchAndLock', () => {
  it('posts the fetchAndLock request and returns the tasks', async () => {
    const t = task('rip-edocs-workspace', { projectNumber: 'P-1', projectName: 'Proj' });
    mockPost.mockResolvedValue({ data: [t] });

    const result = await internals(new ExternalTaskWorker()).fetchAndLock();

    expect(result).toEqual([t]);
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('http://operaton/engine-rest/external-task/fetchAndLock');
    expect(body.topics.map((x: { topicName: string }) => x.topicName)).toEqual([
      'rip-edocs-workspace',
      'rip-edocs-projectmap',
      'rip-relatics-workspace',
      'rip-edocs-document',
    ]);
  });

  it('fetches the author variables for the document topic only', async () => {
    mockPost.mockResolvedValue({ data: [] });
    await internals(new ExternalTaskWorker()).fetchAndLock();
    const topics: Array<{ topicName: string; variables: string[] }> =
      mockPost.mock.calls[0][1].topics;
    const byName = (name: string) => topics.find((t) => t.topicName === name)!.variables;
    expect(byName('rip-edocs-document')).toEqual(
      expect.arrayContaining(['edocsAuthor', 'edocsAuthorName'])
    );
    // A workspace is the project's: its title names no employee.
    expect(byName('rip-edocs-workspace')).not.toContain('edocsAuthor');
  });

  it('returns [] when the response has no data', async () => {
    mockPost.mockResolvedValue({ data: undefined });
    await expect(internals(new ExternalTaskWorker()).fetchAndLock()).resolves.toEqual([]);
  });
});

describe('Operaton credentials (#415)', () => {
  afterEach(() => {
    delete mockOperatonConfig.username;
    delete mockOperatonConfig.password;
  });

  const callOptions = () => mockPost.mock.calls.map((c) => c[2]);

  it('sends the configured credentials on fetchAndLock, complete and failure', async () => {
    mockOperatonConfig.username = 'svc';
    mockOperatonConfig.password = 'pw';
    mockPost.mockResolvedValue({ data: [] });
    const w = internals(new ExternalTaskWorker());

    await w.fetchAndLock();
    await w.completeTask('t-1', {});
    await w.failTask('t-1', 'boom');

    expect(callOptions()).toEqual([
      expect.objectContaining({ auth: { username: 'svc', password: 'pw' } }),
      expect.objectContaining({ auth: { username: 'svc', password: 'pw' } }),
      expect.objectContaining({ auth: { username: 'svc', password: 'pw' } }),
    ]);
  });

  it('sends no auth when no credentials are configured', async () => {
    mockPost.mockResolvedValue({ data: [] });
    const w = internals(new ExternalTaskWorker());

    await w.fetchAndLock();
    await w.completeTask('t-1', {});
    await w.failTask('t-1', 'boom');

    for (const options of callOptions()) {
      expect(options).not.toHaveProperty('auth');
    }
  });
});

describe('handleTask dispatch', () => {
  it('completes the task on success', async () => {
    mockEnsure.mockResolvedValue({ workspaceId: 'ws-1', workspaceName: 'n', created: false });
    mockPost.mockResolvedValue({}); // completeTask
    await internals(new ExternalTaskWorker()).handleTask(
      task('rip-edocs-workspace', { projectNumber: 'P-1', projectName: 'Proj' })
    );
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('http://operaton/engine-rest/external-task/t-1/complete');
    expect(body.variables.edocsWorkspaceId.value).toBe('ws-1');
  });

  it('completes the simulated relatics topic', async () => {
    mockPost.mockResolvedValue({}); // completeTask
    await internals(new ExternalTaskWorker()).handleTask(
      task('rip-relatics-workspace', { projectNumber: 'P-1', projectName: 'Proj' })
    );
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('http://operaton/engine-rest/external-task/t-1/complete');
    expect(body.variables.relaticsWorkspaceSimulated.value).toBe(true);
  });

  it('reports failure to Operaton on an unknown topic', async () => {
    mockPost.mockResolvedValue({}); // failTask
    await internals(new ExternalTaskWorker()).handleTask(task('nope', {}));
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('http://operaton/engine-rest/external-task/t-1/failure');
    expect(body.errorMessage).toMatch(/Unknown topic/);
  });

  it('reports failure when a handler throws (missing variables)', async () => {
    mockPost.mockResolvedValue({});
    await internals(new ExternalTaskWorker()).handleTask(task('rip-edocs-workspace', {}));
    const [url] = mockPost.mock.calls[0];
    expect(url).toBe('http://operaton/engine-rest/external-task/t-1/failure');
  });
});

describe('failTask resilience', () => {
  it('swallows an error when reporting failure itself fails', async () => {
    mockPost.mockRejectedValue(new Error('operaton down'));
    await expect(
      internals(new ExternalTaskWorker()).failTask('t-1', 'original error')
    ).resolves.toBeUndefined();
  });
});

describe('lifecycle', () => {
  it('start() begins polling once and is idempotent; stop() halts', () => {
    const w = new ExternalTaskWorker();
    const pollSpy = jest.spyOn(internals(w), 'poll').mockResolvedValue(undefined);

    w.start();
    expect(internals(w).running).toBe(true);
    expect(pollSpy).toHaveBeenCalledTimes(1);

    w.start(); // already running
    expect(pollSpy).toHaveBeenCalledTimes(1);

    w.stop();
    expect(internals(w).running).toBe(false);
  });
});

describe('poll loop', () => {
  /** The poll loop's own state, beyond the handler internals used above. */
  type PollInternals = WorkerInternals & {
    pollTimeout: ReturnType<typeof setTimeout> | null;
    idlePollInterval: number;
  };
  const pollInternals = (w: ExternalTaskWorker) => w as unknown as PollInternals;

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('does nothing once the worker has been stopped', async () => {
    const w = new ExternalTaskWorker();
    const i = pollInternals(w);
    const fetchSpy = jest.spyOn(i, 'fetchAndLock');

    i.running = false;
    await i.poll();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('backs off for the idle interval when Operaton has no work', async () => {
    const w = new ExternalTaskWorker();
    const i = pollInternals(w);
    i.running = true;
    jest.spyOn(i, 'fetchAndLock').mockResolvedValue([]);

    await i.poll();

    expect(i.pollTimeout).not.toBeNull();
    expect(jest.getTimerCount()).toBe(1);

    // Let the scheduled callback run; it re-enters poll, which returns at once
    // now that the worker is no longer running.
    i.running = false;
    jest.advanceTimersByTime(i.idlePollInterval);
    await Promise.resolve();

    w.stop();
  });

  it('handles every locked task, then polls again immediately', async () => {
    const w = new ExternalTaskWorker();
    const i = pollInternals(w);
    i.running = true;
    const t1 = task('rip-edocs-workspace', {});
    const t2 = task('rip-edocs-document', {});
    jest.spyOn(i, 'fetchAndLock').mockResolvedValue([t1, t2]);
    // Stop after the batch so the tail-call recursion terminates.
    const handleSpy = jest.spyOn(i, 'handleTask').mockImplementation(async () => {
      i.running = false;
    });

    await i.poll();

    expect(handleSpy).toHaveBeenCalledTimes(2);
    expect(handleSpy).toHaveBeenCalledWith(t1);
    expect(handleSpy).toHaveBeenCalledWith(t2);
    // No timer: a non-empty batch re-polls straight away rather than backing off.
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps a failed task from taking the whole batch down', async () => {
    const w = new ExternalTaskWorker();
    const i = pollInternals(w);
    i.running = true;
    const t1 = task('rip-edocs-workspace', {});
    const t2 = task('rip-edocs-document', {});
    jest.spyOn(i, 'fetchAndLock').mockResolvedValue([t1, t2]);
    const handleSpy = jest
      .spyOn(i, 'handleTask')
      .mockRejectedValueOnce(new Error('handler blew up'))
      .mockImplementation(async () => {
        i.running = false;
      });

    await expect(i.poll()).resolves.toBeUndefined();

    expect(handleSpy).toHaveBeenCalledTimes(2);
  });

  it('backs off rather than spinning when fetchAndLock fails', async () => {
    const w = new ExternalTaskWorker();
    const i = pollInternals(w);
    i.running = true;
    jest.spyOn(i, 'fetchAndLock').mockRejectedValue(new Error('operaton down'));

    await i.poll();

    expect(i.pollTimeout).not.toBeNull();
    expect(jest.getTimerCount()).toBe(1);

    i.running = false;
    jest.advanceTimersByTime(i.idlePollInterval);
    await Promise.resolve();

    w.stop();
  });
});

describe('handleTask dispatch — document topic', () => {
  it('completes the rip-edocs-document topic with the uploaded document id', async () => {
    mockUpload.mockResolvedValue({ documentId: 'd1', documentNumber: '555', workspaceId: 'ws-1' });
    mockPost.mockResolvedValue({}); // completeTask

    await internals(new ExternalTaskWorker()).handleTask(
      task('rip-edocs-document', {
        edocsWorkspaceId: 'ws-1',
        projectNumber: 'P-1',
        projectName: 'Proj',
        documentTemplateId: 'rip-intake-report',
        department: 'IVR',
      })
    );

    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('http://operaton/engine-rest/external-task/t-1/complete');
    expect(body.variables.edocsDocumentId.value).toBe('555');
    expect(body.variables.edocsDocumentId_docId.value).toBe('d1');
  });
});
