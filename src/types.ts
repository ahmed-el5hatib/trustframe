export type Finding = {
  title: string;
  detail: string;
  strength: "strong" | "moderate" | "weak" | "info";
  direction: "generated" | "authentic" | "neutral";
  points: number;
  evidence?: Record<string, unknown>;
};

export type Layer = {
  id: "provenance" | "compression" | "signals" | "model";
  name: string;
  status: "generated" | "authentic" | "inconclusive" | "informational" | "unavailable";
  score: number | null;
  summary: string;
  findings: Finding[];
  metrics: Record<string, any>;
};

export type Report = {
  schema: string;
  engine_version: string;
  generated_at: string;
  error?: string;
  file: {
    path: string;
    name: string;
    bytes?: number;
    sha256?: string;
    format?: string;
    mime?: string;
    width?: number;
    height?: number;
    mode?: string;
    has_alpha?: boolean;
    frames?: number;
    dpi?: number[];
  };
  headline: {
    generated_pct: number;
    authentic_pct: number;
    basis_layers: number;
    total_layers: number;
    sentence: string;
  };
  verdict: {
    code: "strong_generation_evidence" | "no_evidence_found" | "conflicting_evidence";
    label: string;
    confidence: "high" | "moderate" | "low";
    summary: string;
  };
  layers: Layer[];
  context: { platform_recompression: Record<string, any> };
  decay?: {
    remaining_pct: number;
    lost_pct: number;
    sentence: string;
    causes: { cause: string; weight: number; detail: string }[];
    present: { kind: string; weight: number; detail: string }[];
    note: string;
  };
  limitations: string[];
  artifacts: { id: string; label: string; path: string }[];
};

export type AnalysisItem = {
  report: Report;
  thumb?: string | null;
};
