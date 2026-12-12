import {
  createKnowledgeConceptService,
  createStateBackedConceptStore,
  purgeStateBackedConceptItem
} from './modules/knowledge-concepts/service.ts';
import { createPdfService } from './modules/pdf/service.ts';
import { createTaskWorkspaceService } from './modules/task-workspaces/service.ts';
import { createPersonalTodoService, createStateBackedTodoStore } from './modules/personal-todos/service.ts';
import { createTaskWorkspaceFiles } from './infrastructure/task-workspace-files.ts';
import { createLocalPurgeTaskReader } from './infrastructure/asset-purge-task-state.ts';
import { createAttachmentTransfer } from './modules/sync/attachment-transfer.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKnowledgeModule } from './modules/knowledge/index.ts';
import { createKnowledgeExtractionCommitService } from './modules/ai/knowledge-extraction-commit.ts';
import { createKnowledgeExtractionTaskService } from './modules/ai/knowledge-extraction-task-service.ts';
import { createKnowledgeHttpHandlers } from './modules/knowledge/http/knowledge-handlers.ts';
import { createFileDataStore } from './infrastructure/file-data-store.ts';
import { createLocalAttachmentStore } from './infrastructure/local-attachment-store.ts';
import { createInMemoryNoteRepository } from './modules/knowledge/infrastructure/note-repository.ts';
import { createInMemoryPdfAnnotationRepository } from './modules/pdf/repository.ts';
import { createInMemoryFolderRepository } from './modules/knowledge/infrastructure/folder-repository.ts';
import { createInMemoryTagRepository } from './modules/knowledge/infrastructure/tag-repository.ts';
import { createInMemoryTagGroupRepository } from './modules/knowledge/infrastructure/tag-group-repository.ts';
import { createInMemoryKnowledgeSpaceRepository } from './modules/knowledge/infrastructure/knowledge-space-repository.ts';
import { createInMemoryContentAnnotationRepository } from './modules/knowledge/infrastructure/content-annotation-repository.ts';
import { createInMemoryNoteVersionRepository } from './modules/knowledge/infrastructure/note-version-repository.ts';
import { createInMemoryKnowledgeItemRepository } from './modules/knowledge/infrastructure/knowledge-item-repository.ts';
import { createInMemoryKnowledgeEvidenceRepository } from './modules/knowledge/infrastructure/knowledge-evidence-repository.ts';
import { createInMemoryKnowledgeArtifactProvenanceRepository } from './modules/knowledge/infrastructure/knowledge-artifact-provenance-repository.ts';
import { createInMemoryLearningObjectiveRepository } from './modules/knowledge/infrastructure/assessment-repository.ts';
import { createInMemoryExamProfileRepository } from './modules/knowledge/infrastructure/assessment-repository.ts';
import { createInMemoryExamFocusRepository } from './modules/knowledge/infrastructure/assessment-repository.ts';
import { createInMemoryQuestionRepository } from './modules/knowledge/infrastructure/assessment-repository.ts';
import { createInMemoryQuestionObjectiveRepository } from './modules/knowledge/infrastructure/assessment-repository.ts';
import { createInMemoryQuestionSourceRepository } from './modules/knowledge/infrastructure/assessment-repository.ts';
import {
  createInMemoryAnalysisScopeRepository,
  createInMemoryAnnotationExclusionRepository,
  createInMemoryAnnotationRevisionRepository
} from './modules/knowledge/infrastructure/annotation-support-repositories.ts';
import { createKnowledgeBaseSnapshotService } from './modules/knowledge/application/knowledge-base-snapshot-service.ts';
import { createNoteDeletionCoordinator } from './modules/knowledge/application/note-deletion-coordinator.ts';
import { createStorageConfig } from './config/storage.config.ts';
import { createLocalSyncService } from './modules/sync/local-provider.ts';
import { createModelSettingsService } from './modules/ai/model-settings.ts';
import { createAiFeatureSettings } from './modules/ai/feature-settings.ts';
import { createOptionalAiRuntime } from './modules/ai/runtime.ts';
import { aiRuntimeLifecycle } from './modules/ai/runtime-lifecycle.ts';
import { reviewedDeepSeekPriceProfile } from './modules/ai/reviewed-price-profile.ts';
import { assertSpacesOwnedBy, resolveSingleOwnerId } from './infrastructure/owner-boundary.ts';

import type { KnowledgeModuleOptions } from './modules/knowledge/index.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LocalCollection } from './infrastructure/local-data-types.ts';
import type { KnowledgeItemRecord } from './modules/knowledge/infrastructure/knowledge-item-repository.ts';
import type { KnowledgeEvidenceRecord } from './modules/knowledge/infrastructure/knowledge-evidence-repository.ts';
import type {
  LearningObjectiveRecord,
  ExamProfileRecord,
  ExamFocusRecord,
  QuestionRecord
} from './modules/knowledge/infrastructure/assessment-repository.ts';

type FileDataStore = ReturnType<typeof createFileDataStore>;
// 注入宿主可能不提供事务能力；不把缺失能力补成运行时默认值。
type OptionalHostCapability =
  | 'assertCurrentFile'
  | 'runTransaction'
  | 'getSyncJournal'
  | 'getPurgeTaskState'
  | 'taskWorkspaceStore'
  | 'knowledgeExtractionCommitStore'
  | 'knowledgeExtractionTaskStore'
  | 'aiRepository'
  | 'coreOperationStore'
  | 'coreOperationStoreError';
interface LocalAppDataStore
  extends Omit<FileDataStore, OptionalHostCapability>, Partial<Pick<FileDataStore, OptionalHostCapability>> {
  deletionFacts?: { has(collection: 'noteVersions', id: unknown): boolean };
}
export interface AppContextOptions extends KnowledgeModuleOptions {
  dataStore?: LocalAppDataStore;
  ownerId?: string;
  uploadsDir?: string;
  storageRootDir?: string;
  legacyUploadsDirs?: string[];
  archiveDirectories?: { exportsDir: string; tempDir: string };
  attachmentStore?: ReturnType<typeof createLocalAttachmentStore> | null;
  knowledgeExtractionMock?: Omit<
    Parameters<typeof createKnowledgeExtractionTaskService<void>>[0],
    'ownerId' | 'store' | 'createContext' | 'commit' | 'receiptStore'
  > | null;
  taskWorkspaceFiles?: Parameters<typeof createTaskWorkspaceService>[0]['files'];
  authorizeTaskWorkspace?: Parameters<typeof createTaskWorkspaceService>[0]['authorize'];
}
export interface PersistentAppContextOptions {
  storageRootDir?: string;
  dataFilePath?: string;
  uploadsDir?: string;
  persistenceDriver?: 'postgres' | 'local-json';
  databaseUrl?: string;
  client?: import('@prisma/client').PrismaClient | null;
  ownerId?: string;
}
// 持久化入口按原顺序逐项添加这些能力；普通内存上下文仍没有这些属性。
interface PersistentContextExtensions {
  ai?: ReturnType<typeof createOptionalAiRuntime>;
  aiOwnerId?: string;
  aiLocation?: 'server';
  close?: () => Promise<void>;
}
interface PersistentHttpExtensions {
  modelSettings?: ReturnType<typeof createModelSettingsService>;
  aiFeatures?: ReturnType<typeof createAiFeatureSettings>;
  aiBudget?: FileDataStore['aiBudgetAuthority'];
}

export interface AppContext extends PersistentContextExtensions {
  taskWorkspaces: ReturnType<typeof createTaskWorkspaceService>;
  taskWorkspaceContext(
    request: IncomingMessage,
    response?: ServerResponse
  ): {
    actor: { kind: 'user'; id: string };
    datasetId: string | null;
    datasetEpoch: string | null;
    guard(): boolean;
  };
  personalTodos: ReturnType<typeof createPersonalTodoService>;
  knowledgeConcepts: ReturnType<typeof createKnowledgeConceptService>;
  knowledgeExtractionCommit: ReturnType<typeof createKnowledgeExtractionCommitService<void>> | null;
  knowledgeExtractionTasks: ReturnType<typeof createKnowledgeExtractionTaskService<void>> | null;
  dataStore: LocalAppDataStore | undefined;
  coreOperationStore: FileDataStore['coreOperationStore'];
  coreOperationStoreError: FileDataStore['coreOperationStoreError'];
  modules: { knowledge: ReturnType<typeof createKnowledgeModule> };
  http: PersistentHttpExtensions & {
    pdf: ReturnType<typeof createPdfService>;
    sync: ReturnType<typeof createLocalSyncService> | null;
    storage: ReturnType<typeof createKnowledgeBaseSnapshotService>;
    knowledge: ReturnType<typeof createKnowledgeHttpHandlers>;
  };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, '..', '..', '..');

export function createAppContext(options: AppContextOptions = {}): AppContext {
  const dataStore = options.dataStore;
  ensureDataCollections(dataStore, [
    'pdfAnnotations',
    'noteVersions',
    'knowledgeItems',
    'knowledgeEvidence',
    'knowledgeArtifactProvenance',
    'learningObjectives',
    'examProfiles',
    'examFocuses',
    'questions',
    'questionObjectives',
    'questionSources',
    'tagGroups',
    'annotationExclusions',
    'annotationRevisions',
    'analysisScopeSnapshots'
  ]);
  const ownerId = resolveOwnerId(options.ownerId, dataStore?.state?.spaces);
  const attachmentStore =
    options.attachmentStore ??
    (dataStore
      ? createLocalAttachmentStore({
          dataStore,
          uploadsDir: options.uploadsDir ?? resolveStoragePath('storage/uploads'),
          storageRootDir: options.storageRootDir ?? workspaceRoot,
          legacyUploadsDirs: options.legacyUploadsDirs
        })
      : null);

  const knowledge = createKnowledgeModule({
    inspectConceptPurge: id => ({
      links:
        dataStore?.state.knowledgeConceptLinks.filter(row => !row.deletedAt && row.knowledgeItemId === id).length ?? 0,
      relations:
        dataStore?.state.knowledgeConceptRelations.filter(row => !row.deletedAt && row.basisItemId === id).length ?? 0
    }),
    purgeConceptItem: id => {
      if (dataStore?.runTransaction)
        purgeStateBackedConceptItem(dataStore as LocalAppDataStore & Pick<FileDataStore, 'runTransaction'>, id);
    },
    pdfAnnotationRepository:
      options.pdfAnnotationRepository ??
      (dataStore
        ? createInMemoryPdfAnnotationRepository({ records: dataStore.state.pdfAnnotations, onChange: dataStore.flush })
        : undefined),
    noteRepository:
      options.noteRepository ??
      (dataStore
        ? createInMemoryNoteRepository({
            records: dataStore.state.notes,
            onChange: dataStore.flush
          })
        : undefined),
    folderRepository:
      options.folderRepository ??
      (dataStore
        ? createInMemoryFolderRepository({
            records: dataStore.state.folders,
            onChange: dataStore.flush
          })
        : undefined),
    tagRepository:
      options.tagRepository ??
      (dataStore
        ? createInMemoryTagRepository({
            records: dataStore.state.tags,
            onChange: dataStore.flush
          })
        : undefined),
    tagGroupRepository:
      options.tagGroupRepository ??
      (dataStore
        ? createInMemoryTagGroupRepository({ records: dataStore.state.tagGroups, onChange: dataStore.flush })
        : undefined),
    knowledgeSpaceRepository:
      options.knowledgeSpaceRepository ??
      (dataStore
        ? createInMemoryKnowledgeSpaceRepository({
            records: dataStore.state.spaces,
            onChange: dataStore.flush
          })
        : undefined),
    contentAnnotationRepository:
      options.contentAnnotationRepository ??
      (dataStore
        ? createInMemoryContentAnnotationRepository({
            records: dataStore.state.contentAnnotations,
            onChange: dataStore.flush
          })
        : undefined),
    annotationExclusionRepository:
      options.annotationExclusionRepository ??
      (dataStore
        ? createInMemoryAnnotationExclusionRepository({
            records: dataStore.state.annotationExclusions,
            onChange: dataStore.flush
          })
        : undefined),
    annotationRevisionRepository:
      options.annotationRevisionRepository ??
      (dataStore
        ? createInMemoryAnnotationRevisionRepository({
            records: dataStore.state.annotationRevisions,
            onChange: dataStore.flush
          })
        : undefined),
    analysisScopeRepository:
      options.analysisScopeRepository ??
      (dataStore
        ? createInMemoryAnalysisScopeRepository({
            records: dataStore.state.analysisScopeSnapshots,
            onChange: dataStore.flush
          })
        : undefined),
    noteVersionRepository:
      options.noteVersionRepository ??
      (dataStore
        ? createInMemoryNoteVersionRepository({
            records: dataStore.state.noteVersions,
            onChange: dataStore.flush,
            // 已删除的本机恢复副本仍按 ID 可读，但重新保存同正文必须使用新 ID。
            canReuse: version => !dataStore.deletionFacts?.has('noteVersions', version.id)
          })
        : undefined),
    knowledgeItemRepository:
      options.knowledgeItemRepository ??
      (dataStore
        ? createInMemoryKnowledgeItemRepository<KnowledgeItemRecord<unknown>>({
            records: dataStore.state.knowledgeItems,
            onChange: dataStore.flush
          })
        : undefined),
    knowledgeEvidenceRepository:
      options.knowledgeEvidenceRepository ??
      (dataStore
        ? createInMemoryKnowledgeEvidenceRepository<KnowledgeEvidenceRecord<unknown, unknown>>({
            records: dataStore.state.knowledgeEvidence,
            onChange: dataStore.flush
          })
        : undefined),
    knowledgeArtifactProvenanceRepository:
      options.knowledgeArtifactProvenanceRepository ??
      (dataStore
        ? createInMemoryKnowledgeArtifactProvenanceRepository({
            records: dataStore.state.knowledgeArtifactProvenance,
            onChange: dataStore.flush
          })
        : undefined),
    learningObjectiveRepository:
      options.learningObjectiveRepository ??
      (dataStore
        ? createInMemoryLearningObjectiveRepository<LearningObjectiveRecord>({
            records: dataStore.state.learningObjectives,
            onChange: dataStore.flush
          })
        : undefined),
    examProfileRepository:
      options.examProfileRepository ??
      (dataStore
        ? createInMemoryExamProfileRepository<ExamProfileRecord>({
            records: dataStore.state.examProfiles,
            onChange: dataStore.flush
          })
        : undefined),
    examFocusRepository:
      options.examFocusRepository ??
      (dataStore
        ? createInMemoryExamFocusRepository<ExamFocusRecord>({
            records: dataStore.state.examFocuses,
            onChange: dataStore.flush
          })
        : undefined),
    questionRepository:
      options.questionRepository ??
      (dataStore
        ? createInMemoryQuestionRepository<QuestionRecord>({
            records: dataStore.state.questions,
            onChange: dataStore.flush
          })
        : undefined),
    questionObjectiveRepository:
      options.questionObjectiveRepository ??
      (dataStore
        ? createInMemoryQuestionObjectiveRepository({
            records: dataStore.state.questionObjectives,
            onChange: dataStore.flush
          })
        : undefined),
    questionSourceRepository:
      options.questionSourceRepository ??
      (dataStore
        ? createInMemoryQuestionSourceRepository({
            records: dataStore.state.questionSources,
            onChange: dataStore.flush
          })
        : undefined),
    runTransaction: dataStore?.runTransaction ? operation => dataStore.runTransaction!(operation) : undefined,
    getPurgeTombstone: dataStore?.getSyncJournal
      ? (collection, id) => dataStore.getSyncJournal!().tombstones?.[JSON.stringify([collection, id])] ?? null
      : undefined,
    readPurgeTaskState: createLocalPurgeTaskReader(dataStore),
    getPurgeDatasetEpoch: dataStore?.getSyncJournal ? () => dataStore.getSyncJournal!().epoch : undefined,
    enforceReferences: options.enforceReferences ?? true,
    noteVersionCoalescing: options.noteVersionCoalescing
  });
  const noteDeletionCoordinator = createNoteDeletionCoordinator<
    ReturnType<typeof knowledge.noteService.permanentlyDeleteNote>,
    ReturnType<typeof knowledge.noteService.emptyRecycleBin>,
    string,
    ReturnType<NonNullable<typeof attachmentStore>['detachAttachmentsForNotes']>
  >({
    noteService: knowledge.noteService,
    noteRepository: knowledge.repositories.noteRepository,
    noteVersionRepository: knowledge.repositories.noteVersionRepository,
    contentAnnotationRepository: knowledge.repositories.contentAnnotationRepository,
    annotationExclusionRepository: knowledge.repositories.annotationExclusionRepository,
    annotationRevisionRepository: knowledge.repositories.annotationRevisionRepository,
    attachmentStore,
    removePdfAnnotations: ids => {
      if (dataStore)
        for (let i = dataStore.state.pdfAnnotations.length - 1; i >= 0; i--)
          if (ids.includes(dataStore.state.pdfAnnotations[i].noteId)) dataStore.state.pdfAnnotations.splice(i, 1);
    },
    runTransaction: dataStore?.runTransaction ? operation => dataStore.runTransaction!(operation) : undefined
  });

  const extractionContext = () => ({
    repositories: knowledge.repositories,
    knowledgeItemService: knowledge.knowledgeItemService,
    aiRepository: dataStore!.aiRepository!
  });
  const knowledgeExtractionCommit =
    dataStore?.knowledgeExtractionCommitStore && dataStore.aiRepository
      ? createKnowledgeExtractionCommitService<void>({
          store: dataStore.knowledgeExtractionCommitStore,
          ownerId,
          createContext: extractionContext,
          clock: options.knowledgeExtractionMock?.clock
        })
      : null;
  const knowledgeExtractionTasks =
    options.knowledgeExtractionMock && knowledgeExtractionCommit && dataStore!.knowledgeExtractionTaskStore
      ? createKnowledgeExtractionTaskService<void>({
          ...options.knowledgeExtractionMock,
          ownerId,
          store: dataStore!.knowledgeExtractionTaskStore!,
          createContext: extractionContext,
          commit: knowledgeExtractionCommit,
          receiptStore: dataStore!.knowledgeExtractionCommitStore!
        })
      : null;
  const taskStore = dataStore?.taskWorkspaceStore ?? null;
  let taskFiles = options.taskWorkspaceFiles ?? null;
  if (taskStore && !taskFiles) {
    try {
      taskFiles = createTaskWorkspaceFiles({
        uploadsDirectory: options.uploadsDir ?? resolveStoragePath('storage/uploads')
      });
    } catch {
      /* 文件能力关闭不影响普通笔记或文字工作区。 */
    }
  }
  const taskWorkspaces = createTaskWorkspaceService({
    store: taskStore,
    files: taskFiles,
    authorize: options.authorizeTaskWorkspace ?? (ctx => ctx.actor?.kind === 'user' && ctx.actor.id === ownerId)
  });
  const taskWorkspaceContext = (request: IncomingMessage, response?: ServerResponse) => {
    const deadline = Date.now() + 30_000;
    return {
      actor: { kind: 'user' as const, id: ownerId },
      ...(taskStore?.readSnapshot(tx => tx.identity()) ?? { datasetId: null, datasetEpoch: null }),
      guard: () => !request.aborted && !(response?.destroyed && !response.writableFinished) && Date.now() < deadline
    };
  };
  const knowledgeConcepts = createKnowledgeConceptService({
    store:
      dataStore?.state && dataStore.runTransaction
        ? createStateBackedConceptStore(dataStore as LocalAppDataStore & Pick<FileDataStore, 'runTransaction'>)
        : null
  });
  const personalTodos = createPersonalTodoService({
    store:
      dataStore?.state && dataStore.runTransaction
        ? createStateBackedTodoStore(dataStore as LocalAppDataStore & Pick<FileDataStore, 'runTransaction'>)
        : null
  });
  return {
    taskWorkspaces,
    taskWorkspaceContext,
    personalTodos,
    knowledgeConcepts,
    knowledgeExtractionCommit,
    knowledgeExtractionTasks,
    dataStore,
    coreOperationStore: dataStore?.coreOperationStore ?? null,
    coreOperationStoreError: dataStore?.coreOperationStoreError ?? null,
    modules: {
      knowledge
    },
    http: {
      pdf: createPdfService({
        dataStore,
        knowledge,
        uploadsDir: options.uploadsDir ?? resolveStoragePath('storage/uploads'),
        storageRootDir: options.storageRootDir ?? workspaceRoot,
        archiveDirectories: options.archiveDirectories,
        ownerId
      }),
      sync: dataStore
        ? createLocalSyncService(
            dataStore,
            knowledge.noteService,
            ownerId,
            createAttachmentTransfer({
              uploadsDir: options.uploadsDir ?? resolveStoragePath('storage/uploads'),
              storageRootDir: options.storageRootDir ?? workspaceRoot
            })
          )
        : null,
      storage: createKnowledgeBaseSnapshotService({
        dataStore,
        attachmentStore,
        ownerId,
        validateAttachmentNote: dataStore ? noteId => knowledge.noteService.getNote(noteId) : null
      }),
      knowledge: createKnowledgeHttpHandlers({
        knowledgeModule: knowledge,
        noteDeletionCoordinator,
        ownerId
      })
    }
  };
}

/** @param {{storageRootDir?: string, dataFilePath?: string, uploadsDir?: string, persistenceDriver?: 'postgres' | 'local-json', databaseUrl?: string, client?: import('@prisma/client').PrismaClient, ownerId?: string}} options */
export function createPersistentAppContext({
  storageRootDir = workspaceRoot,
  dataFilePath = resolveStoragePath('storage/data/knowledge-base.json', storageRootDir),
  uploadsDir = resolveStoragePath(process.env.STORAGE_UPLOADS_DIR || 'storage/uploads', storageRootDir),
  persistenceDriver = createStorageConfig(process.env).persistenceDriver,
  databaseUrl = createStorageConfig(process.env).databaseUrl,
  client = null,
  ownerId
}: PersistentAppContextOptions = {}) {
  if (persistenceDriver === 'postgres') {
    return createPostgresAppContext({
      databaseUrl,
      client,
      storageRootDir,
      uploadsDir,
      ownerId
    });
  }
  const dataStore = createFileDataStore(dataFilePath);
  const context = createAppContext({ dataStore, uploadsDir, storageRootDir, ownerId });
  return configureLocalAi(context, { dataStore, storageRootDir, uploadsDir, ownerId });
}

export function configureLocalAi(
  context: AppContext,
  {
    dataStore,
    storageRootDir,
    uploadsDir,
    ownerId,
    accountCredentialFile,
    providerFetch
  }: {
    dataStore: FileDataStore;
    storageRootDir: string;
    uploadsDir: string;
    ownerId?: string;
    accountCredentialFile?: string;
    providerFetch?: typeof fetch;
  }
) {
  const modelSettings = createModelSettingsService({ filePath: accountCredentialFile, fetchImpl: providerFetch });
  context.http.modelSettings = modelSettings;
  context.http.aiFeatures = createAiFeatureSettings({ filePath: path.join(storageRootDir, 'ai-features.json') });
  context.http.aiBudget = dataStore.aiBudgetAuthority;
  context.ai = createOptionalAiRuntime(
    {
      modelSettings,
      fetchImpl: providerFetch,
      repository: dataStore.aiRepository,
      uploadsDir,
      balanceFile: path.join(storageRootDir, 'ai-balance.json'),
      budgetSettingsFile: path.join(storageRootDir, 'ai-budget-settings.json'),
      budgetAlertsFile: path.join(storageRootDir, 'ai-budget-alerts.json'),
      accessStore: dataStore.aiAccessStore,
      conversationStore: dataStore.aiConversationStore,
      actionStore: dataStore.aiActionStore,
      coreOperationStore: context.coreOperationStore,
      knowledge: context.modules.knowledge,
      budgetAuthority: dataStore.aiBudgetAuthority,
      priceProfile: reviewedDeepSeekPriceProfile,
      // 每个提炼回合开始时读取当前开关；关闭（默认）时模型拿不到 knowledge_propose。
      knowledgeProposals: async () => (await context.http.aiFeatures!.get()).knowledgeProposals,
      allowExternal: process.env.KNOWRA_AI_EGRESS_ENABLED !== '0',
      contextSources: {
        ...context.modules.knowledge.repositories,
        ownerId: resolveOwnerId(ownerId, dataStore.state.spaces),
        spaceRepository: context.modules.knowledge.repositories.knowledgeSpaceRepository
      }
    },
    {
      enabled: !dataStore.aiRuntimeError && process.env.KNOWRA_AI_ENABLED !== '0',
      unavailableReason: dataStore.aiRuntimeError ? 'AI 私有存储无效，核心资料仍可使用。' : 'AI 功能已关闭。'
    }
  );
  context.aiOwnerId = resolveOwnerId(ownerId, dataStore.state.spaces);
  context.aiLocation = 'server';
  let closing: Promise<void> | undefined;
  context.close = () =>
    (closing ??= (async () => {
      const results = await Promise.allSettled([
        aiRuntimeLifecycle(context.ai).close(),
        context.knowledgeExtractionTasks?.close()
      ]);
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    })());
  return context;
}

export function resolveStoragePath(targetPath: string, storageRootDir = workspaceRoot) {
  if (path.isAbsolute(targetPath)) {
    return targetPath;
  }

  return path.resolve(storageRootDir, targetPath);
}

function resolveOwnerId(value: string | undefined, spaces: Parameters<typeof assertSpacesOwnedBy>[0] = []) {
  const configuredOwnerId = value ?? process.env.KNOWRA_OWNER_ID;
  const ownerId = resolveSingleOwnerId({
    configuredOwnerId,
    spaces,
    fallbackOwnerId: 'demo'
  });
  assertSpacesOwnedBy(spaces, ownerId);
  return ownerId;
}

function ensureDataCollections(dataStore: AppContextOptions['dataStore'], collectionNames: LocalCollection[]) {
  if (!dataStore?.state) return;
  for (const collectionName of collectionNames) {
    if (!Array.isArray(dataStore.state[collectionName])) {
      dataStore.state[collectionName] = [];
    }
  }
}

async function createPostgresAppContext(options: PersistentAppContextOptions) {
  const { createPostgresAppContext: createContext } = await import('./postgres-app.factory.ts');
  return createContext(options);
}

export { createPostgresAppContext };
