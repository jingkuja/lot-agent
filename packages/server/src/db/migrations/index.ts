import { marketingAutomaticCreation } from "./0040-marketing-automatic-creation.js";
import { marketingReferenceAnalysis } from "./0039-marketing-reference-analysis.js";
import { feishuPersonalChannel } from "./0038-feishu-personal-channel.js";
import { virtualPayment } from "./0033-virtual-payment.js";
import { marketingVideoProjects } from "./0036-marketing-video-projects.js";
import { agentRunState } from "./0034-agent-run-state.js";
import { klingVoiceTasks } from "./0035-kling-voice-tasks.js";
import { conversationProjects } from "./0031-conversation-projects.js";
import { knowledgeReviewFixes } from "./0030-knowledge-review-fixes.js";
import { knowledgeAccess } from "./0029-knowledge-access.js";
import { knowledgeIndexSpaces } from "./0028-knowledge-index-spaces.js";
import { knowledgeManagementCompletion } from "./0027-knowledge-management-completion.js";
import { knowledgeIndex } from "./0026-knowledge-index.js";
import { knowledgeJobs } from "./0025-knowledge-jobs.js";
import { knowledgeFoundation } from "./0024-knowledge-foundation.js";
import type { Migration } from "../migration-runner.js";
import { feishuIntegration } from "./0037-feishu.js";
import { baseline } from "./0001-baseline.js";
import { messageSeq } from "./0002-message-seq.js";
import { conversationRunLease } from "./0003-conversation-run-lease.js";
import { digitalEmployeeProfile } from "./0004-digital-employee-profile.js";
import { digitalEmployeeProfileChangeDraft } from "./0005-digital-employee-profile-change-draft.js";
import { customerRegion } from "./0006-customer-region.js";
import { uploadOriginalName } from "./0007-upload-original-name.js";
import { customerCohortSnapshot } from "./0008-customer-cohort-snapshot.js";
import { cohortGenerationMethod } from "./0009-cohort-generation-method.js";
import { digitalEmployeeFollowUpCopy } from "./0010-digital-employee-follow-up-copy.js";
import { marketingMaterials } from "./0011-marketing-materials.js";
import { opportunityAdvisor } from "./0012-opportunity-advisor.js";
import { customerAcquisition } from "./0013-customer-acquisition.js";
import { conversationWorkflows } from "./0014-conversation-workflows.js";
import { campaignSelectedAssets } from "./0015-campaign-selected-assets.js";
import { customerProductMarketingLink } from "./0016-customer-product-marketing-link.js";
import { repeatableManualOpportunityDiscovery } from "./0017-repeatable-manual-opportunity-discovery.js";
import { managedNewApiKey } from "./0018-managed-new-api-key.js";
import { userPhone } from "./0019-user-phone.js";
import { cohortAutomationSettings } from "./0020-cohort-automation-settings.js";
import { marketingProductFaqNotes } from "./0021-marketing-product-faq-notes.js";
import { userWechat } from "./0022-user-wechat.js";
import { imageShare } from "./0023-image-share.js";

// Static array (no fs scan — dynamic directory scanning isn't reliable once
// this ships through tsup's bundling). To add a migration: create
// `NNNN-name.ts` exporting a `Migration`, import it here, and append it.
export const migrations: Migration[] = [
  baseline,
  messageSeq,
  conversationRunLease,
  digitalEmployeeProfile,
  digitalEmployeeProfileChangeDraft,
  customerRegion,
  uploadOriginalName,
  customerCohortSnapshot,
  cohortGenerationMethod,
  digitalEmployeeFollowUpCopy,
  marketingMaterials,
  opportunityAdvisor,
  customerAcquisition,
  conversationWorkflows,
  campaignSelectedAssets,
  customerProductMarketingLink,
  repeatableManualOpportunityDiscovery,
  managedNewApiKey,
  userPhone,
  cohortAutomationSettings,
  marketingProductFaqNotes,
  userWechat,
  imageShare,
  knowledgeFoundation,
  knowledgeJobs,
  knowledgeIndex,
  knowledgeManagementCompletion,
  knowledgeIndexSpaces,
  knowledgeAccess,
  knowledgeReviewFixes,
  conversationProjects,
  virtualPayment,
  agentRunState,
  klingVoiceTasks,
  marketingVideoProjects,
  feishuIntegration,
  feishuPersonalChannel,
  marketingReferenceAnalysis,
  marketingAutomaticCreation,
  marketingShotDurations,
  marketingTextOperations,
  marketingAnalysisRetention,
  marketingResultRecovery,
  marketingAnalysisUploads,
  marketingVideoQueue,
  marketingPrivateMaterials,
  deploymentFeedbackRequestId,
  marketingUnknownRelease,
  marketingTextOperationKinds,
  taskErrorCode,
  digitalTwinVoices,
  marketingShotRevisions,
  marketingTextCancelled,
  marketingVideoNarrations,
  digitalPresenter,
  marketingClipGatewayFailures,
  marketingVideoKeyArts,
  taskTiming,
  presenterClipGatewayFailures,
  marketingBackgroundRequests,
  marketingPrivateOutputs,
  marketingDraftSnapshots,
  marketingAnalysisNoResponse,
  marketingAnalysisSubmitted,
  marketingKeyArtStarted,
  assetReviewFlags,
  employeeSettings,
  draftDismissed,
  discoveryMode,
  employeeBriefs,
  employeeWorkPreferences,
  employeeSchedules,
  marketingProductDocuments,
  productDocumentImports,
  productDocumentOcrPages,
  employeeAssignments,
  assignmentDecisions,
  assignmentTeam,
  businessProfile,
  marketingProductImages,
  imageCallReceipts,
  imageAssetRoles,
  comicDramaWorkspace,
  comicDramaLibrary,
  comicDramaCast,
  comicDramaGeneration,
  comicDramaVideo,
  comicDramaEdits,
  comicDramaRenders,
  comicDramaDelivery,
  comicDramaDirectorActions,
  comicDramaOperations,
  comicDramaSpeechRelease,
  comicDramaV1Features,
  assignmentSchedules,
  comicDramaV1Remediation,
  comicVideoCredits,
  comicDramaMaterialGeneration,
  comicDramaReferenceVideo,
  comicDramaSettlements,
  comicDramaHierarchy,
  comicDramaQueues,
  comicDramaPreparation,
  comicDramaCharacterDrama,
  comicDramaRenderDeletion,
  comicDramaEphemeralPreview,
  comicDramaEditTasks,
  volcAssets,
  comicDramaVoices,
  comicDramaCharacterGender,
  comicDramaVideoTakeArchive,
  comicDramaStyleProfiles,
  comicDramaLibraryDeletion,
  comicDramaMaterialDrama,
  comicDramaTemporaryVoices,
  modelSettings,
  pruneAudioPortraitModelSettings,
  chatSubmissionKey,
  modelIdentity,
];
import { marketingShotDurations } from "./0041-marketing-shot-durations.js";

import { marketingTextOperations } from "./0042-marketing-text-operations.js";
import { marketingAnalysisRetention } from "./0043-marketing-analysis-retention.js";
import { marketingResultRecovery } from "./0044-marketing-result-recovery.js";
import { marketingAnalysisUploads } from "./0045-marketing-analysis-uploads.js";
import { marketingVideoQueue } from "./0046-marketing-video-queue.js";
import { marketingPrivateMaterials } from "./0047-marketing-private-materials.js";
import { deploymentFeedbackRequestId } from "./0048-deployment-feedback-request-id.js";
import { marketingUnknownRelease } from "./0049-marketing-unknown-release.js";
import { marketingTextOperationKinds } from "./0050-marketing-text-operation-kinds.js";
import { taskErrorCode } from "./0051-task-error-code.js";
import { digitalTwinVoices } from "./0052-digital-twin-voices.js";
import { marketingShotRevisions } from "./0053-marketing-shot-revisions.js";
import { marketingTextCancelled } from "./0054-marketing-text-cancelled.js";
import { marketingVideoNarrations } from "./0055-marketing-video-narrations.js";
import { digitalPresenter } from "./0056-digital-presenter.js";
import { marketingClipGatewayFailures } from "./0057-marketing-clip-gateway-failures.js";
import { marketingVideoKeyArts } from "./0058-marketing-video-key-arts.js";
import { taskTiming } from "./0059-task-timing.js";
import { presenterClipGatewayFailures } from "./0060-presenter-clip-gateway-failures.js";
import { marketingBackgroundRequests } from "./0061-marketing-background-requests.js";
import { marketingPrivateOutputs } from "./0062-marketing-private-outputs.js";
import { marketingDraftSnapshots } from "./0063-marketing-draft-snapshots.js";
import { marketingAnalysisNoResponse } from "./0064-marketing-analysis-no-response.js";
import { marketingAnalysisSubmitted } from "./0065-marketing-analysis-submitted.js";
import { marketingKeyArtStarted } from "./0066-marketing-key-art-started.js";
import { assetReviewFlags } from "./0067-asset-review-flags.js";
import { employeeSettings } from "./0068-employee-settings.js";
import { draftDismissed } from "./0069-draft-dismissed.js";
import { discoveryMode } from "./0070-discovery-mode.js";
import { employeeBriefs } from "./0071-employee-briefs.js";
import { employeeWorkPreferences } from "./0072-employee-work-preferences.js";
import { employeeSchedules } from "./0073-employee-schedules.js";
import { marketingProductDocuments } from "./0074-marketing-product-documents.js";
import { productDocumentImports } from "./0075-product-document-imports.js";
import { productDocumentOcrPages } from "./0076-product-document-ocr-pages.js";
import { employeeAssignments } from "./0077-employee-assignments.js";
import { assignmentDecisions } from "./0078-assignment-decisions.js";
import { assignmentTeam } from "./0079-assignment-team.js";
import { businessProfile } from "./0080-business-profile.js";
import { marketingProductImages } from "./0081-marketing-product-images.js";
import { imageCallReceipts } from "./0082-image-call-receipts.js";
import { imageAssetRoles } from "./0083-image-asset-roles.js";
import { comicDramaWorkspace } from "./0084-comic-drama-workspace.js";
import { comicDramaLibrary } from "./0085-comic-drama-library.js";
import { comicDramaCast } from "./0086-comic-drama-cast.js";
import { comicDramaGeneration } from "./0087-comic-drama-generation.js";
import { comicDramaVideo } from "./0088-comic-drama-video.js";
import { comicDramaEdits } from "./0089-comic-drama-edits.js";
import { comicDramaRenders } from "./0090-comic-drama-renders.js";
import { comicDramaDelivery } from "./0091-comic-drama-delivery.js";
import { comicDramaDirectorActions } from "./0092-comic-drama-director-actions.js";
import { comicDramaOperations } from "./0093-comic-drama-operations.js";
import { comicDramaSpeechRelease } from "./0094-comic-drama-speech-release.js";
import { comicDramaV1Features } from "./0095-comic-drama-v1-features.js";
import { assignmentSchedules } from "./0096-assignment-schedules.js";
import { comicDramaV1Remediation } from "./0097-comic-drama-v1-remediation.js";
import { comicVideoCredits } from "./0098-comic-video-credits.js";
import { comicDramaMaterialGeneration } from "./0099-comic-drama-material-generation.js";
import { comicDramaReferenceVideo } from "./0100-comic-drama-reference-video.js";
import { comicDramaSettlements } from "./0101-comic-drama-settlements.js";
import { comicDramaHierarchy } from "./0102-comic-drama-hierarchy.js";
import { comicDramaQueues } from "./0103-comic-drama-queues.js";
import { comicDramaPreparation } from "./0104-comic-drama-preparation.js";
import { comicDramaCharacterDrama } from "./0105-comic-drama-character-drama.js";
import { comicDramaRenderDeletion } from "./0106-comic-drama-render-deletion.js";
import { comicDramaEphemeralPreview } from "./0107-comic-drama-ephemeral-preview.js";
import { comicDramaEditTasks } from "./0108-comic-drama-edit-tasks.js";
import { volcAssets } from "./0109-volc-assets.js";
import { comicDramaVoices } from "./0110-comic-drama-voices.js";
import { comicDramaCharacterGender } from "./0111-comic-drama-character-gender.js";
import { comicDramaVideoTakeArchive } from "./0112-comic-drama-video-take-archive.js";
import { comicDramaStyleProfiles } from "./0113-comic-drama-style-profiles.js";
import { comicDramaLibraryDeletion } from "./0114-comic-drama-library-deletion.js";
import { comicDramaMaterialDrama } from "./0115-comic-drama-material-drama.js";
import { comicDramaTemporaryVoices } from "./0116-comic-drama-temporary-voices.js";
import { modelSettings } from "./0117-model-settings.js";
import { pruneAudioPortraitModelSettings } from "./0118-prune-audio-portrait-model-settings.js";
import { chatSubmissionKey } from "./0119-chat-submission-key.js";
import { modelIdentity } from "./0120-model-identity.js";
