/**
 * The pacing planner lives in `shared` because the renderer shows the same
 * duration estimate the main process will actually use.
 */
export {
  planKeystrokes,
  estimateDurationMs,
  effectiveCps,
  MAX_AUTOTYPE_LENGTH,
  type PlannedStep,
  type PlanOptions,
} from '../../shared/autotypePlan';
