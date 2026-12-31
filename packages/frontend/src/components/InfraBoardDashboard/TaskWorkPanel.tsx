import { useState, useEffect } from 'react';
import type { Task } from '@ronl/shared';
import { businessApi } from '../../services/api';
import ProcessVarsDisclosure from '../process/ProcessVarsDisclosure';
import TaskCompletion from '../rip-documents/TaskCompletion';
import SigningPanel from '../signing/SigningPanel';
import { useTaskSignature } from '../signing/useTaskSignature';

/** Inline claim + complete panel for a single Operaton task. */
export default function TaskWorkPanel({
  task,
  onDone,
  onClaimed,
  zonderClaim = false,
}: {
  task: Task;
  onDone: (completed: Task) => void;
  /** After a successful claim: the parent refreshes the open tasks, so the list and the diagram show the new assignee. */
  onClaimed: () => void;
  /** Whoever manages the task finishes it without putting it on their own name. */
  zonderClaim?: boolean;
}) {
  const [claiming, setClaiming] = useState(false);
  const [isClaimed, setIsClaimed] = useState(!!task.assignee);
  const [variables, setVariables] = useState<Record<string, unknown> | null>(null);
  const sig = useTaskSignature(task.id);
  const [detailLoading, setDetailLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Process variables on mount so they're visible before claiming. The
  // signing spec comes from useTaskSignature, which degrades to "no
  // signature required" on its own when its fetch fails, so a blip there
  // never blanks the variables shown here.
  useEffect(() => {
    setDetailLoading(true);
    businessApi.task
      .variables(task.id)
      .then((res) => {
        if (res.success) setVariables(res.data as Record<string, unknown>);
      })
      .catch(() => undefined)
      .finally(() => setDetailLoading(false));
  }, [task.id]);

  const claim = async () => {
    setClaiming(true);
    setMsg(null);
    const res = await businessApi.task.claim(task.id).catch(() => ({ success: false }));
    setClaiming(false);
    if (res.success) {
      setIsClaimed(true);
      onClaimed();
    } else {
      setMsg({ type: 'err', text: 'Claimen mislukt.' });
    }
  };

  return (
    <div className="pb-task-panel">
      <div className="pb-task-panel-head">
        <span className="pb-task-name">{task.name}</span>
        <span className={`v2-taken-pill ${isClaimed ? 'claimed' : 'open'}`}>
          {isClaimed ? 'Geclaimd' : 'Open'}
        </span>
      </div>

      <dl className="v2-taken-meta">
        <div>
          <dt>Aangemaakt</dt>
          <dd>{new Date(task.created).toLocaleString('nl-NL')}</dd>
        </div>
        {task.due && (
          <div>
            <dt>Deadline</dt>
            <dd className={new Date(task.due).getTime() < Date.now() ? 'v2-taken-overdue' : ''}>
              {new Date(task.due).toLocaleString('nl-NL')}
            </dd>
          </div>
        )}
        <div>
          <dt>Status</dt>
          <dd>{isClaimed ? 'Geclaimd' : 'Openstaand'}</dd>
        </div>
        <div>
          <dt>Taak ID</dt>
          <dd className="v2-taken-mono">{task.id}</dd>
        </div>
      </dl>

      <ProcessVarsDisclosure key={task.id} variables={variables} loading={detailLoading} />

      {msg && (
        <div className={`v2-taken-msg v2-taken-msg-${msg.type === 'ok' ? 'success' : 'error'}`}>
          {msg.text}
        </div>
      )}

      <section className="v2-taken-section">
        <h3>Acties</h3>
        {!isClaimed && !zonderClaim ? (
          <button type="button" className="v2-btn" onClick={claim} disabled={claiming}>
            {claiming ? 'Claimen…' : 'Taak claimen'}
          </button>
        ) : sig.loading ? (
          // Neither form nor panel until we know which applies: the form
          // would let a signature task be approved without signing.
          <p className="v2-taken-state">Ondertekening controleren…</p>
        ) : sig.spec?.required ? (
          // No completion message here either, for the same reason as below:
          // onDone unmounts this panel, so anything set alongside it dies in
          // the same tick and never paints. The parent owns the confirmation.
          // A decline also completes the task server-side, so it ends the
          // same way: the board refreshes and the case loops back.
          <SigningPanel
            key={task.id}
            taskId={task.id}
            spec={sig.spec}
            onCompleted={() => onDone(task)}
            onDeclined={() => onDone(task)}
          />
        ) : (
          <TaskCompletion
            task={task}
            variables={variables}
            // No success message here: onDone unmounts this panel, so anything
            // set alongside it is destroyed in the same tick and never paints.
            // The parent owns the confirmation instead, because it survives.
            onCompleted={() => onDone(task)}
            onError={() => setMsg({ type: 'err', text: 'Opslaan mislukt.' })}
          />
        )}
      </section>
    </div>
  );
}
