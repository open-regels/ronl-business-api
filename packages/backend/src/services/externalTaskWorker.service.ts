import axios, { type AxiosRequestConfig } from 'axios';
import { config } from '@utils/config';
import { createLogger } from '@utils/logger';
import { getErrorMessage } from '@utils/errors';
import { operatonBasicAuth } from '@utils/operaton-auth';
import { EdocsCaseFolderIncompleteError, edocsService } from '@services/edocs.service';
import { leesProject, legProjectResultaatVast } from '@/infra-zaakmap/zaakmap.db';
import type { ZaakmapProject, ZaakmapStatus } from '@ronl/shared';
import { operatonService } from '@services/operaton.service';
import { edocsAuthorFrom } from '@services/edocs-author';
import { renderTemplate } from '@services/document/renderTemplate';
import { toMarkdown } from '@services/document/toMarkdown';

const logger = createLogger('external-task-worker');

/**
 * Templates migrated off the hardcoded renderDocumentContent() switch.
 * Deleting this set — and the switch with it — is the follow-up, once the
 * rendered output has been reviewed in eDOCS for a real project. Only rip-pdp
 * migrates now: it is the document the ValidSign signature touches, so
 * converting the other two would change documents for no benefit here.
 */
const TEMPLATE_RENDERER_MIGRATED = new Set(['rip-pdp']);

/**
 * Operaton hands worker variables over as { value, type } envelopes;
 * renderTemplate wants a plain map. Only `.value` survives here — no
 * truthiness coercion — so a legitimately `false` or `0` variable value
 * passes through unchanged and it is renderTemplate's own
 * undefined/null/'' em-dash check that decides, not this flattener.
 */
function flattenVariables(
  variables: Record<string, { value: unknown; type: string }>
): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(variables)) {
    flat[key] = entry?.value;
  }
  return flat;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface ExternalTask {
  id: string;
  topicName: string;
  processInstanceId: string;
  variables: Record<string, { value: unknown; type: string }>;
}

interface FetchAndLockRequest {
  workerId: string;
  maxTasks: number;
  usePriority: boolean;
  asyncResponseTimeout: number;
  topics: Array<{
    topicName: string;
    lockDuration: number;
    variables: string[];
  }>;
}

// ─── Worker ───────────────────────────────────────────────────────────────────

/**
 * ExternalTaskWorker
 *
 * Polls Operaton's external task API and handles two topics:
 *
 *   rip-edocs-workspace
 *     Reads:  projectNumber, projectName
 *     Writes: edocsWorkspaceId, edocsWorkspaceName, edocsWorkspaceCreated
 *
 *   rip-edocs-projectmap (R2.1 "Aanmaken projectmap eDOCS")
 *     Reads:  projectNumber, projectName, zaakmapKeuze, municipality
 *     Writes: edocsWorkspaceId ('' when there is none), edocsWorkspaceName,
 *             edocsWorkspaceCreated, edocsWorkspaceError (only on failure)
 *     Like rip-edocs-workspace, but never fails the task: creating a
 *     workspace still 500s on the DM server, and a project without one has
 *     to be able to go on. Linking then says there is no projectmap.
 *     With zaakmapKeuze set, the case folder is the one chosen at the start
 *     (infra_zaakmap_project), and the outcome is recorded there too.
 *
 *   rip-relatics-workspace (simulated — no real Relatics integration yet)
 *     Reads:  projectNumber, projectName
 *     Writes: relaticsWorkspaceId, relaticsWorkspaceName, relaticsWorkspaceCreated,
 *             relaticsWorkspaceSimulated
 *
 *   rip-edocs-document
 *     Reads:  edocsWorkspaceId, projectNumber, projectName,
 *             documentTemplateId, edocsDocumentVariableName
 *     Writes: <edocsDocumentVariableName> (document number),
 *             <edocsDocumentVariableName>_docId
 *
 * Start via start() during server startup. Stop via stop() on SIGTERM/SIGINT.
 */
/**
 * Why the R2.1 step found no projectmap, as the instance records it in
 * edocsWorkspaceError. A refused create (EdocsWorkspaceCreateError, matched by
 * its code) means the search worked and found nothing; anything else is the
 * search itself failing.
 */
function projectmapFailureReason(error: unknown, projectNumber: string, message: string): string {
  const e = error as { code?: string; status?: number } | null;
  if (e?.code === 'EDOCS_WORKSPACE_CREATE_REFUSED') {
    const status = typeof e.status === 'number' ? ` (HTTP ${e.status})` : '';
    return `Geen projectmap gevonden voor ${projectNumber}; eDOCS weigerde er een aan te maken${status}.`;
  }
  return `Projectmap zoeken in eDOCS mislukt: ${message}`;
}

/** Creating a case folder: about 60 folders at 0.3 s each, with room for a slow eDOCS. */
const CASE_FOLDER_LOCK_MS = 10 * 60_000;

interface ZaakmapUitkomst {
  edocsMapId: string | null;
  naam: string;
  status: ZaakmapStatus;
  melding: string | null;
}

export class ExternalTaskWorker {
  private readonly workerId = `ronl-worker-${process.pid}`;
  private readonly operatonBaseUrl: string;
  private running = false;
  private pollTimeout: ReturnType<typeof setTimeout> | null = null;

  // Reduce the long-poll window in dev below the network timeout threshold
  private readonly asyncResponseTimeout = process.env.NODE_ENV === 'production' ? 20_000 : 5_000;
  private readonly lockDuration = 60_000;
  private readonly idlePollInterval = 5_000;

  constructor() {
    this.operatonBaseUrl = config.operaton.baseUrl;
  }

  // ─── Lifecycle ───────────────────────────────────────────────────────────────

  start(): void {
    if (this.running) return;
    this.running = true;
    logger.info('ExternalTaskWorker starting', {
      workerId: this.workerId,
      topics: [
        'rip-edocs-workspace',
        'rip-edocs-projectmap',
        'rip-relatics-workspace',
        'rip-edocs-document',
      ],
    });
    void this.poll();
  }

  stop(): void {
    this.running = false;
    if (this.pollTimeout) {
      clearTimeout(this.pollTimeout);
      this.pollTimeout = null;
    }
    logger.info('ExternalTaskWorker stopped');
  }

  // ─── Poll loop ────────────────────────────────────────────────────────────────

  private async poll(): Promise<void> {
    if (!this.running) return;

    try {
      const tasks = await this.fetchAndLock();

      if (tasks.length === 0) {
        this.pollTimeout = setTimeout(() => void this.poll(), this.idlePollInterval);
        return;
      }

      await Promise.allSettled(tasks.map((task) => this.handleTask(task)));
    } catch (err) {
      logger.error('Poll error', { error: getErrorMessage(err) });
      this.pollTimeout = setTimeout(() => void this.poll(), this.idlePollInterval);
      return;
    }

    void this.poll();
  }

  // ─── Fetch & lock ─────────────────────────────────────────────────────────────

  private async fetchAndLock(): Promise<ExternalTask[]> {
    const body: FetchAndLockRequest = {
      workerId: this.workerId,
      maxTasks: 10,
      usePriority: false,
      asyncResponseTimeout: this.asyncResponseTimeout,
      topics: [
        {
          topicName: 'rip-edocs-workspace',
          lockDuration: this.lockDuration,
          variables: ['projectNumber', 'projectName'],
        },
        {
          topicName: 'rip-edocs-projectmap',
          lockDuration: this.lockDuration,
          variables: ['projectNumber', 'projectName', 'zaakmapKeuze', 'municipality'],
        },
        {
          topicName: 'rip-relatics-workspace',
          lockDuration: this.lockDuration,
          variables: ['projectNumber', 'projectName'],
        },
        {
          topicName: 'rip-edocs-document',
          lockDuration: this.lockDuration,
          variables: [
            'edocsWorkspaceId',
            // The employee who acted, recorded as "namens …" (spec §6).
            'edocsAuthor',
            'edocsAuthorName',
            'projectNumber',
            'projectName',
            'documentTemplateId',
            'edocsDocumentVariableName',
            'confirmedScope',
            'confirmedBudget',
            'confirmedTimeline',
            'intakeMeetingDate',
            'intakeDecisions',
            'intakeAgreements',
            'psDate',
            'psLocation',
            'psOutcomes',
            'psActionPoints',
            'psRisksIdentified',
            'projectManager',
            'projectSupporter',
            'environmentalManager',
            'projectControlManager',
            'psNotes',
            'riskFileReference',
            'pdpNotes',
            'assignedRoles',
            'contributorId',
            'clientId',
            'projectType',
            'department',
          ],
        },
      ],
    };

    const response = await axios.post<ExternalTask[]>(
      `${this.operatonBaseUrl}/external-task/fetchAndLock`,
      body,
      this.requestOptions()
    );

    return response.data ?? [];
  }

  // ─── Task dispatch ────────────────────────────────────────────────────────────

  private async handleTask(task: ExternalTask): Promise<void> {
    logger.info('Handling task', {
      taskId: task.id,
      topic: task.topicName,
      processInstanceId: task.processInstanceId,
    });

    try {
      let outputVariables: Record<string, { value: unknown; type: string }> = {};

      switch (task.topicName) {
        case 'rip-edocs-workspace':
          outputVariables = await this.handleEnsureWorkspace(task);
          break;
        case 'rip-edocs-projectmap':
          outputVariables = await this.handleProjectmap(task);
          break;
        case 'rip-relatics-workspace':
          outputVariables = this.handleCreateRelaticsWorkspace(task);
          break;
        case 'rip-edocs-document':
          outputVariables = await this.handleUploadDocument(task);
          break;
        default:
          throw new Error(`Unknown topic: ${task.topicName}`);
      }

      await this.completeTask(task.id, outputVariables);

      logger.info('Task completed', {
        taskId: task.id,
        topic: task.topicName,
        outputKeys: Object.keys(outputVariables),
      });
    } catch (err) {
      logger.error('Task failed', {
        taskId: task.id,
        topic: task.topicName,
        error: getErrorMessage(err),
      });
      await this.failTask(task.id, getErrorMessage(err));
    }
  }

  // ─── Topic handlers ───────────────────────────────────────────────────────────

  private async handleEnsureWorkspace(
    task: ExternalTask
  ): Promise<Record<string, { value: unknown; type: string }>> {
    const projectNumber = String(task.variables['projectNumber']?.value ?? '');
    const projectName = String(task.variables['projectName']?.value ?? '');

    if (!projectNumber || !projectName) {
      throw new Error(
        `rip-edocs-workspace: missing required variables. Got projectNumber="${projectNumber}", projectName="${projectName}"`
      );
    }

    const result = await edocsService.ensureWorkspace(projectNumber, projectName);

    return {
      edocsWorkspaceId: { value: result.workspaceId, type: 'String' },
      edocsWorkspaceName: { value: result.workspaceName, type: 'String' },
      edocsWorkspaceCreated: { value: result.created, type: 'Boolean' },
    };
  }

  /**
   * rip-edocs-projectmap — "Aanmaken projectmap eDOCS" (R2.1). Finds the
   * project's workspace or tries to create it, and always completes: a
   * failure is recorded on the instance (edocsWorkspaceError) and logged, not
   * turned into an incident, so a project is never held in R2.1 by eDOCS.
   */
  private async handleProjectmap(
    task: ExternalTask
  ): Promise<Record<string, { value: unknown; type: string }>> {
    const projectNumber = String(task.variables['projectNumber']?.value ?? '');
    const projectName = String(task.variables['projectName']?.value ?? '');
    const none = (reason: string) => ({
      edocsWorkspaceId: { value: '', type: 'String' },
      edocsWorkspaceCreated: { value: false, type: 'Boolean' },
      edocsWorkspaceError: { value: reason, type: 'String' },
    });
    if (!projectNumber) return none('Geen projectnummer bekend.');
    try {
      const tenantId = String(task.variables['municipality']?.value ?? '');
      const project =
        task.variables['zaakmapKeuze']?.value && tenantId
          ? await leesProject(tenantId, projectNumber)
          : null;
      if (project) {
        // Creating a case folder can take longer than the lock.
        await this.extendLock(task.id, CASE_FOLDER_LOCK_MS);
        const zaakmap = await this.zaakmapVan(project, tenantId, projectName || projectNumber);
        await this.legZaakmapVast(tenantId, projectNumber, zaakmap);
        if (!zaakmap.edocsMapId) return none(zaakmap.melding ?? '');
        return {
          edocsWorkspaceId: { value: zaakmap.edocsMapId, type: 'String' },
          edocsWorkspaceName: { value: zaakmap.naam, type: 'String' },
          edocsWorkspaceCreated: { value: zaakmap.status === 'aangemaakt', type: 'Boolean' },
        };
      }
      const result = await edocsService.ensureWorkspace(
        projectNumber,
        projectName || projectNumber
      );
      if (!result.workspaceId) return none('eDOCS gaf geen werkruimte terug.');
      return {
        edocsWorkspaceId: { value: String(result.workspaceId), type: 'String' },
        edocsWorkspaceName: { value: result.workspaceName, type: 'String' },
        edocsWorkspaceCreated: { value: result.created, type: 'Boolean' },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn('rip-edocs-projectmap: no workspace, continuing without', {
        processInstanceId: task.processInstanceId,
        projectNumber,
        error: message,
      });
      return none(projectmapFailureReason(error, projectNumber, message).slice(0, 500));
    }
  }

  /** The case folder the project chose at the start, or why it goes on without one. */
  private async zaakmapVan(
    project: ZaakmapProject,
    tenantId: string,
    projectName: string
  ): Promise<ZaakmapUitkomst> {
    const { projectNummer, structuur } = project;
    // A case folder stopped halfway is continued, not linked as it is.
    const halfweg = project.status === 'aanmaken' ? project.edocsMapId : null;
    const bekend = halfweg ? null : (project.edocsMapId ?? project.bestaandId);
    if (bekend) {
      // Checked when it was chosen. The name is only shown, so eDOCS failing
      // to give it, or the service account not seeing it, changes nothing.
      const map = await edocsService.findFolder(bekend).catch(() => null);
      return {
        edocsMapId: bekend,
        naam: map?.name ?? bekend,
        status: project.edocsMapId ? project.status : 'gekoppeld',
        melding: project.melding,
      };
    }
    const zonder = (melding: string): ZaakmapUitkomst => ({
      edocsMapId: null,
      naam: '',
      status: 'zonder-map',
      melding: melding.slice(0, 500),
    });
    if (!structuur) return zonder('Bij dit project is geen mapstructuur bewaard.');
    try {
      const map = await edocsService.ensureCaseFolder(projectNummer, projectName, structuur, {
        rootId: halfweg,
        onRoot: (edocsMapId) =>
          this.legZaakmapVast(tenantId, projectNummer, {
            edocsMapId,
            naam: '',
            status: 'aanmaken',
            melding: 'De zaakmap wordt aangemaakt.',
          }),
      });
      if (!map) {
        return zonder(
          `Geen zaakmap gevonden voor ${projectNummer}, en mappen aanmaken in eDOCS staat uit.`
        );
      }
      return {
        edocsMapId: map.workspaceId,
        naam: map.workspaceName,
        status: map.created ? 'aangemaakt' : 'gevonden',
        melding: map.gesimuleerd
          ? `Gesimuleerd: ${structuur.mappen.length - 1} mappen, niet in eDOCS aangemaakt.`
          : null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof EdocsCaseFolderIncompleteError) {
        // Documents can go in the case folder as far as it got; the next run
        // for this project goes on where this one stopped.
        logger.warn('rip-edocs-projectmap: case folder stopped halfway', {
          projectNumber: projectNummer,
          rootId: error.rootId,
          error: message,
        });
        return {
          edocsMapId: error.rootId,
          naam: `${projectNummer} ${projectName}`,
          status: 'aanmaken',
          melding:
            `Zaakmap ${error.rootId} is half aangemaakt (${error.gemaakt} van ${error.totaal} mappen): ${message}`.slice(
              0,
              500
            ),
        };
      }
      logger.warn('rip-edocs-projectmap: no case folder, continuing without', {
        projectNumber: projectNummer,
        error: message,
      });
      return zonder(`Zaakmap zoeken in eDOCS mislukt: ${message}`);
    }
  }

  /** For the project's own record; the process already has what it needs. */
  private async legZaakmapVast(
    tenantId: string,
    projectNumber: string,
    { edocsMapId, status, melding }: ZaakmapUitkomst
  ): Promise<void> {
    try {
      await legProjectResultaatVast(tenantId, projectNumber, { edocsMapId, status, melding });
    } catch (error) {
      logger.error('rip-edocs-projectmap: outcome not recorded on the project', {
        projectNumber,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * rip-relatics-workspace — "Laten aanmaken workspace Relatics".
   *
   * There is no Relatics integration yet, so this is always simulated: it
   * completes the external task with a deterministic fake workspace reference so
   * the process can advance while stepping through it. Swap the body for a real
   * Relatics client call when that integration lands.
   */
  private handleCreateRelaticsWorkspace(
    task: ExternalTask
  ): Record<string, { value: unknown; type: string }> {
    const projectNumber = String(task.variables['projectNumber']?.value ?? '');
    const projectName = String(task.variables['projectName']?.value ?? '');
    const workspaceId = `sim-relatics-${projectNumber.replace(/[^a-zA-Z0-9]/g, '-') || 'unknown'}`;

    logger.info('[simulated] Relatics workspace created', {
      projectNumber,
      projectName,
      workspaceId,
    });

    return {
      relaticsWorkspaceId: { value: workspaceId, type: 'String' },
      relaticsWorkspaceName: { value: `${projectNumber} — ${projectName}`, type: 'String' },
      relaticsWorkspaceCreated: { value: true, type: 'Boolean' },
      relaticsWorkspaceSimulated: { value: true, type: 'Boolean' },
    };
  }

  private async handleUploadDocument(
    task: ExternalTask
  ): Promise<Record<string, { value: unknown; type: string }>> {
    const workspaceId = String(task.variables['edocsWorkspaceId']?.value ?? '');
    const projectNumber = String(task.variables['projectNumber']?.value ?? '');
    const projectName = String(task.variables['projectName']?.value ?? '');
    const templateId = String(task.variables['documentTemplateId']?.value ?? '');
    const department = String(task.variables['department']?.value ?? '');
    const outputVariableName = String(
      task.variables['edocsDocumentVariableName']?.value ?? 'edocsDocumentId'
    );

    if (!workspaceId || !templateId || !department) {
      throw new Error(
        `rip-edocs-document: missing required variables. Got workspaceId="${workspaceId}", templateId="${templateId}", department="${department}"`
      );
    }

    const migrated = TEMPLATE_RENDERER_MIGRATED.has(templateId);
    const content = migrated
      ? toMarkdown(
          renderTemplate(
            await operatonService.getDeployedTemplate(task.processInstanceId, templateId),
            flattenVariables(task.variables)
          )
        )
      : this.renderDocumentContent(templateId, task.variables);
    const extension = migrated ? 'md' : 'txt';
    const contentBase64 = Buffer.from(content, 'utf-8').toString('base64');
    const filename = `${templateId}-${projectNumber}.${extension}`;
    const docName = `${projectNumber} — ${this.templateIdToLabel(templateId)} — ${projectName}`;

    const author = edocsAuthorFrom(task.variables);
    const result = await edocsService.uploadDocument(workspaceId, filename, contentBase64, {
      docName,
      department,
      ...(author && { author }),
    });

    return {
      [outputVariableName]: { value: result.documentNumber, type: 'String' },
      [`${outputVariableName}_docId`]: { value: result.documentId, type: 'String' },
    };
  }

  /** JSON headers, plus the engine credentials when configured (#415). */
  private requestOptions(): AxiosRequestConfig {
    const auth = operatonBasicAuth();
    return { headers: { 'Content-Type': 'application/json' }, ...(auth && { auth }) };
  }

  // ─── Complete / fail ─────────────────────────────────────────────────────────

  private async completeTask(
    taskId: string,
    variables: Record<string, { value: unknown; type: string }>
  ): Promise<void> {
    await axios.post(
      `${this.operatonBaseUrl}/external-task/${taskId}/complete`,
      { workerId: this.workerId, variables },
      this.requestOptions()
    );
  }

  /** More time for one task. A refusal is logged: the work goes on, and may still finish in time. */
  private async extendLock(taskId: string, newDuration: number): Promise<void> {
    try {
      await axios.post(
        `${this.operatonBaseUrl}/external-task/${taskId}/extendLock`,
        { workerId: this.workerId, newDuration },
        this.requestOptions()
      );
    } catch (err) {
      logger.warn('Could not extend the lock of a task', { taskId, error: getErrorMessage(err) });
    }
  }

  private async failTask(taskId: string, errorMessage: string): Promise<void> {
    try {
      await axios.post(
        `${this.operatonBaseUrl}/external-task/${taskId}/failure`,
        { workerId: this.workerId, errorMessage, retries: 0, retryTimeout: 0 },
        this.requestOptions()
      );
    } catch (err) {
      logger.error('Failed to report task failure to Operaton', {
        taskId,
        error: getErrorMessage(err),
      });
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  private renderDocumentContent(
    templateId: string,
    variables: Record<string, { value: unknown; type: string }>
  ): string {
    const v = (key: string): string => String(variables[key]?.value ?? '—');

    const header = [
      'Province of Flevoland — Infrastructure',
      `Project: ${v('projectName')} (${v('projectNumber')})`,
      `Generated: ${new Date().toISOString()}`,
      '─'.repeat(60),
      '',
    ].join('\n');

    switch (templateId) {
      case 'rip-intake-report':
        return [
          header,
          'INTAKE REPORT (Column 2)',
          '',
          `Decisions: ${v('intakeDecisions')}`,
          `Agreements: ${v('intakeAgreements')}`,
          `Confirmed scope: ${v('confirmedScope')}`,
          `Confirmed budget: ${v('confirmedBudget')}`,
          `Confirmed timeline: ${v('confirmedTimeline')}`,
          `Meeting date: ${v('intakeMeetingDate')}`,
        ].join('\n');

      case 'rip-psu-report':
        return [
          header,
          'PSU REPORT (Column 3)',
          '',
          `PSU date: ${v('psDate')}`,
          `Location: ${v('psLocation')}`,
          `Project manager: ${v('projectManager')}`,
          `Outcomes: ${v('psOutcomes')}`,
          `Action points: ${v('psActionPoints')}`,
          `Risks: ${v('psRisksIdentified')}`,
        ].join('\n');

      case 'rip-pdp':
        return [
          header,
          'PRELIMINARY DESIGN PRINCIPLES (Column 4)',
          '',
          `Scope: ${v('confirmedScope')}`,
          `Budget: ${v('confirmedBudget')}`,
          `Timeline: ${v('confirmedTimeline')}`,
          `Risk dossier (Relatics): ${v('riskFileReference')}`,
          `Design principles: ${v('pdpNotes')}`,
        ].join('\n');

      default:
        return `${header}\nDocument: ${templateId}\n\n(No template renderer registered for this template ID)`;
    }
  }

  // Deliberately English and deliberately a separate table from
  // `rip-swimlane/doc-label.ts`'s DOC_LABELS, which maps these same three
  // slugs to Dutch names: this one names the rendered eDOCS document itself
  // (folding it into DOC_LABELS would change live eDOCS document names),
  // while doc-label.ts drives on-screen labels for the RIP UI. Two maps
  // keying the same slugs to different values on purpose — if you're
  // reconciling them, don't.
  private templateIdToLabel(templateId: string): string {
    const labels: Record<string, string> = {
      'rip-intake-report': 'Intake Report',
      'rip-psu-report': 'PSU Report',
      'rip-pdp': 'Preliminary Design Principles',
    };
    return labels[templateId] ?? templateId;
  }
}

export const externalTaskWorker = new ExternalTaskWorker();
export default externalTaskWorker;
