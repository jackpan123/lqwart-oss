import type { MinimaxH3Cost } from './minimax-h3';

/**
 * Read-only production dry-run report. It is a product contract (not a
 * server-only model type) so the production UI can render the same readiness
 * and quote the API returns, without importing DB code into the client.
 */
export interface ProductionPreflightIssue {
  code: string;
  message: string;
  shotId?: string;
  lineId?: string;
}

export interface ProductionPreflightShot {
  shotId: string;
  title: string | null;
  durationSeconds: number | null;
  aspectRatio: string | null;
  frameReady: boolean;
  videoReady: boolean;
  speakingCharacters: number;
  lipsync: boolean;
}

export interface DirectorProductionPreflight {
  ok: boolean;
  model: { slug: string; name: string } | null;
  resolution: string | null;
  route: {
    id: string;
    providerSlug: string;
    providerModelId: string;
    priority: number;
  } | null;
  nativeMinimaxH3: boolean;
  /**
   * Native 768 lip-sync output is not provider-verified in this session.
   * Results below 768 are rejected at result acceptance; this field never
   * claims a quality pass.
   */
  lipsyncNative768: 'unverified' | 'verified' | 'not_applicable';
  dimensions: { width: number; height: number } | null;
  shots: ProductionPreflightShot[];
  costs: {
    /** Image/frame input charges known from the same form catalogue. */
    imageCredits: number | null;
    videoCredits: number | null;
    dialogueCredits: number | null;
    lipsyncCredits: number | null;
    reviewBudgetUsd: number | null;
    /** Sum of all currently known components; null when none are known. */
    totalKnownCredits: number | null;
    /** False when a required form/price/estimate is unavailable or pending. */
    complete: boolean;
    /** The quote always assumes all selected media is regenerated. */
    assumption: 'all_regeneration';
    upstream: MinimaxH3Cost | null;
    notes: string[];
  };
  issues: ProductionPreflightIssue[];
}
