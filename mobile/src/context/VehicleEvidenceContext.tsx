import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react';

export type SessionPhoto = {
  uri: string;
  base64: string;
  mimeType: string;
  width?: number;
  height?: number;
};

export type EnginePart = {
  name: string;
  description: string;
};

export type EngineEvidence = {
  photo: SessionPhoto;
  summary: string;
  parts: EnginePart[];
};

export type WarningUrgency =
  | 'stop_safely'
  | 'service_soon'
  | 'check_when_convenient';

export type DashboardLight = {
  name: string;
  color: string;
  meaning: string;
  urgency: WarningUrgency;
  confidence: 'high' | 'medium' | 'low';
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DashboardResult = {
  isDashboard: boolean;
  summary: string;
  lights: DashboardLight[];
};

export type DashboardEvidence = {
  photo: SessionPhoto;
  result: DashboardResult | null;
};

export type SymptomUrgency =
  | 'stop_safely'
  | 'service_soon'
  | 'monitor';

export type EvidenceReview = {
  source:
    | 'User report'
    | 'Engine-bay scan'
    | 'Dashboard scan';
  relevance: 'used' | 'reviewed_not_relevant';
  observation: string;
};

export type SymptomAssessment = {
  summary: string;
  urgency: SymptomUrgency;
  evidenceReview: EvidenceReview[];
  possibleCauses: string[];
  safeNextSteps: string[];
  mechanicNotes: string[];
};

export type SymptomReport = {
  vehicle: string;
  symptom: string;
  timing: string;
  recentChanges: string;
  assessment: SymptomAssessment;
  createdAt: string;
};

type VehicleEvidenceContextValue = {
  engineEvidence: EngineEvidence | null;
  dashboardEvidence: DashboardEvidence | null;
  symptomReport: SymptomReport | null;

  setEngineEvidence: (
    evidence: EngineEvidence | null,
  ) => void;

  setDashboardEvidence: (
    evidence: DashboardEvidence | null,
  ) => void;

  setSymptomReport: (
    report: SymptomReport | null,
  ) => void;
};

const VehicleEvidenceContext =
  createContext<VehicleEvidenceContextValue | null>(
    null,
  );

export function VehicleEvidenceProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [engineEvidence, setEngineEvidence] =
    useState<EngineEvidence | null>(null);

  const [
    dashboardEvidence,
    setDashboardEvidence,
  ] = useState<DashboardEvidence | null>(null);

  const [symptomReport, setSymptomReport] =
    useState<SymptomReport | null>(null);

  const value = useMemo<VehicleEvidenceContextValue>(
    () => ({
      engineEvidence,
      dashboardEvidence,
      symptomReport,
      setEngineEvidence,
      setDashboardEvidence,
      setSymptomReport,
    }),
    [
      engineEvidence,
      dashboardEvidence,
      symptomReport,
    ],
  );

  return (
    <VehicleEvidenceContext.Provider value={value}>
      {children}
    </VehicleEvidenceContext.Provider>
  );
}

export function useVehicleEvidence() {
  const context = useContext(
    VehicleEvidenceContext,
  );

  if (!context) {
    throw new Error(
      'useVehicleEvidence must be used inside VehicleEvidenceProvider.',
    );
  }

  return context;
}
