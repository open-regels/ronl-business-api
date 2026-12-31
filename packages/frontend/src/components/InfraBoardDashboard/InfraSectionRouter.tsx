import type { KeycloakUser } from '@ronl/shared';
import {
  phaseCodeFromSectionId,
  phaseSectionId,
  PLANNING_SECTION_ID,
  ZAAKMAP_SECTION_ID,
} from '../../pages/infra-board/board.config';
import type { BoardPlek } from '../../pages/infra-board/board-plek';
import type { TenantConfig } from '../../services/tenant';
import MijnTaken from './MijnTaken';
import Projectenoverzicht from './Projectenoverzicht';
import MijnProjecten from './MijnProjecten';
import Beheer from './Beheer';
import LogboekPagina from './LogboekPagina';
import Projectteams from './Projectteams';
import Standaardplanning from './Standaardplanning';
import PhaseDetail from './PhaseDetail';
import ZaakmapSjabloonPagina from './ZaakmapSjabloonPagina';
import { getMockUpdates } from '../../pages/infra-board/infra-board.data';
import { INFRA_PROCESS_KEYS } from '../../services/infra.api';

// Reused, unchanged V1 components for Beheer:
import FaseladderOverview from './FaseladderOverview';
import ArchiefSection from '../CaseworkerDashboard/ArchiefSection';
import ProfielSection from '../CaseworkerDashboard/ProfielSection';
import RollenSection from '../CaseworkerDashboard/RollenSection';
import IouGebruiksscenarioSection from '../CaseworkerDashboard/IouGebruiksscenarioSection';
import IouFeedbackSection from '../CaseworkerDashboard/IouFeedbackSection';
import IouZakenSection from '../CaseworkerDashboard/IouZakenSection';
import GereedschapSection from '../CaseworkerDashboard/GereedschapSection';

function ProjectUpdatesView() {
  return (
    <div className="pb-view">
      <div className="pb-phase-titlebar">
        <h3>Project-updates</h3>
      </div>
      <div className="pb-updates-list">
        {getMockUpdates().map((up, i) => {
          const [d1, d2] = up.datum.split(' ');
          return (
            <div className="pb-update" key={i}>
              <div className="d">
                {d1}
                <br />
                {d2}
              </div>
              <div className="x">
                <span className="proj">{up.proj}</span> — {up.tekst}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface Props {
  plek: BoardPlek;
  onGa: (plek: BoardPlek) => void;
  user: KeycloakUser | null;
  tenantConfig: TenantConfig | null;
  /** The open section has changes that leaving it would lose. */
  onUnsavedChange?: (unsaved: boolean) => void;
}

/** What the open tab shows. */
export default function InfraSectionRouter({
  plek,
  onGa,
  user,
  tenantConfig,
  onUnsavedChange,
}: Props) {
  const openOnderdeel = (onderdeel?: string) => onGa({ tab: 'beheer', onderdeel });

  if (plek.tab === 'taken') return <MijnTaken user={user} onGa={onGa} />;
  if (plek.tab === 'project') {
    return <MijnProjecten project={plek.project} fase={plek.fase} user={user} onGa={onGa} />;
  }
  if (plek.tab === 'overzicht') {
    return (
      <Projectenoverzicht
        weergave={plek.weergave ?? 'tabel'}
        onWeergave={(weergave) => onGa({ tab: 'overzicht', weergave })}
        onOpen={(project, fase) => onGa({ tab: 'project', project, ...(fase ? { fase } : {}) })}
      />
    );
  }

  const { onderdeel } = plek;
  if (!onderdeel) return <Beheer taak={plek.taak} onGa={onGa} />;
  const phaseCode = phaseCodeFromSectionId(onderdeel);

  const eigen = {
    logboek: <LogboekPagina user={user} />,
    projectteams: <Projectteams />,
    [PLANNING_SECTION_ID]: <Standaardplanning onUnsavedChange={onUnsavedChange} />,
  }[onderdeel];

  // The existing sections, unchanged.
  const inhoud = () => {
    if (phaseCode)
      return <PhaseDetail phaseCode={phaseCode} onBack={() => openOnderdeel('faseladder')} />;
    switch (onderdeel) {
      case ZAAKMAP_SECTION_ID:
        return <ZaakmapSjabloonPagina user={user} onUnsavedChange={onUnsavedChange} />;
      case 'faseladder':
        return <FaseladderOverview onOpenPhase={(code) => openOnderdeel(phaseSectionId(code))} />;
      case 'archief':
        return <ArchiefSection boardId="infra-board" allowProcessKeys={INFRA_PROCESS_KEYS} />;
      case 'project-updates':
        return <ProjectUpdatesView />;
      case 'rollen':
        return <RollenSection user={user} />;
      case 'iou-gebruiksscenario':
        return <IouGebruiksscenarioSection />;
      case 'iou-feedback':
        return <IouFeedbackSection />;
      case 'iou-actieve-zaken':
        return <IouZakenSection state="opened" />;
      case 'iou-archief':
        return <IouZakenSection state="closed" />;
      case 'gereedschap-overzicht':
        return <GereedschapSection user={user} />;
      default:
        return <ProfielSection user={user} tenantConfig={tenantConfig} showManualFetch={false} />;
    }
  };
  return (
    <>
      <button type="button" className="ib-link" onClick={() => openOnderdeel()}>
        Terug naar Beheer
      </button>
      {eigen ?? <div className="ib-panel ib-bestaand">{inhoud()}</div>}
    </>
  );
}
