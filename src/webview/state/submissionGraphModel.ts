import type {
  BlockingTrackedFile,
  PullRequestSnapshot,
  RepositorySnapshot,
  RepositorySubmissionSnapshot,
  WebviewToExtensionMessage,
} from '../../shared/contracts';
import type { UiState } from './viewTypes';
import { submissionTitle } from '../../shared/studyWeek';

/** 제출 그래프 렌더에 공유하는 파생 플래그입니다. */
export interface SubmissionGraphFacts {
  /** 최근 PR을 우선하며 닫힌 PR도 포함합니다. 없으면 아직 연결할 PR을 확인하지 못한 상태입니다. */
  pullRequest: PullRequestSnapshot | undefined;
  /** 표시용 커밋 배열 중 pushed=false가 하나라도 있는지입니다. 배열 자체가 비어 있지 않은 것과 다릅니다. */
  hasUnpushed: boolean;
  /** 원격 상태 조회 실패 여부입니다. 로컬 작업까지 없다는 뜻은 아니므로 그래프 전체를 숨기는 기준으로 쓰지 않습니다. */
  remoteUnavailable: boolean;
  /** 표시할 차단 사유가 있는지입니다. 원격 조회 실패 상태에서도 로컬 이력 문제로 true일 수 있습니다. */
  blocked: boolean;
  /** 스테이징(풀이 외 포함) 또는 미푸시 커밋이 있는지입니다. 조회 실패 중에도 남길 화면을 결정합니다. */
  hasLocalWork: boolean;
  /** 로컬·원격 커밋, 파일, PR 중 타임라인에 표시할 항목이 있는지입니다. 작업 버튼의 허용 여부와는 다릅니다. */
  hasTimeline: boolean;
  /** 공식 remote 부재 또는 공식 main보다 뒤처진 경우입니다. 동기화 실행 가능 여부는 canSync로 따로 판단합니다. */
  needsOfficialSync: boolean;
  /** 공식 main보다 뒤처졌지만 동기화할 수 없고 사유도 있을 때만 별도 문제 안내를 표시합니다. */
  showSyncIssue: boolean;
}

/** 제출 그래프가 그릴 화면 종류입니다. unavailable은 레이아웃이 아니라 배너로 다룹니다. */
export type SubmissionGraphLayout =
  | { type: 'loading'; title: string; description?: string }
  | { type: 'unsupported'; reason: string }
  | { type: 'auth-only'; reason: string; needsSignIn: boolean }
  | { type: 'empty-sync' }
  | { type: 'empty-idle' }
  | { type: 'timeline' };

/** 그래프 버튼의 표시 문구와 비활성 이유입니다. 전송 메시지는 입력값이 필요한 경우가 있어 뷰가 만듭니다. */
export interface GraphAction {
  label: string;
  disabled: boolean;
  title?: string;
}

/** 입력값 없이 고정 메시지를 보내는 제출 헤더 버튼입니다. */
export interface HeaderAction extends GraphAction {
  message: WebviewToExtensionMessage;
}

/** 동기화를 막는 파일을 종류별로 나눈 표시 모델입니다. */
export interface BlockingFilesModel {
  otherFiles: BlockingTrackedFile[];
  stagedSolutions: BlockingTrackedFile[];
  conflicts: BlockingTrackedFile[];
}

const DEFAULT_SYNC_DISABLED = '스테이징·풀이 외 추적 파일 수정과 미푸시 커밋을 먼저 정리해 주세요.';

/** 제출 스냅샷에서 그래프가 반복 계산하던 플래그를 한 번만 만듭니다. */
export function submissionGraphFacts(
  submission: RepositorySubmissionSnapshot,
): SubmissionGraphFacts {
  const pullRequest = submission.pullRequest ?? submission.activePullRequest;
  const hasUnpushed = submission.pendingCommits.some(({ pushed }) => !pushed);
  const hasStaged = submission.stagedFiles.length > 0;
  const hasOtherStaged = submission.otherStagedFiles.length > 0;
  return {
    pullRequest,
    hasUnpushed,
    remoteUnavailable: submission.status === 'unavailable',
    blocked: Boolean(submission.blockedReason),
    hasLocalWork: hasStaged || hasOtherStaged || hasUnpushed,
    hasTimeline:
      hasStaged ||
      hasOtherStaged ||
      submission.pendingCommits.length > 0 ||
      submission.forkFiles.length > 0 ||
      submission.otherForkFiles.length > 0 ||
      Boolean(pullRequest),
    needsOfficialSync: !submission.hasCanonicalRemote || submission.behindOfficialMain,
    showSyncIssue:
      submission.behindOfficialMain &&
      !submission.canSync &&
      Boolean(submission.syncDisabledReason),
  };
}

/**
 * 제출 그래프의 최상위 화면을 우선순위대로 결정합니다.
 * 원격 조회 실패라도 로컬 작업이 있으면 타임라인과 인증 배너를 함께 표시합니다.
 * 따라서 unavailable을 항상 오류 전용 화면으로 바꾸면 로컬 커밋 정보가 가려집니다.
 */
export function submissionGraphLayout(
  submission: RepositorySubmissionSnapshot | undefined,
): SubmissionGraphLayout {
  if (!submission || submission.status === 'checking') {
    return {
      type: 'loading',
      title: '제출 상태를 확인하는 중…',
      description: submission ? '포크, 커밋과 PR 상태를 불러오고 있습니다.' : undefined,
    };
  }
  if (submission.status === 'unsupported') {
    return {
      type: 'unsupported',
      reason:
        submission.fork.reason ??
        'DaleStudy/leetcode-study 포크에서만 제출 기능을 사용할 수 있습니다.',
    };
  }
  const facts = submissionGraphFacts(submission);
  /** 원격 조회 실패만으로 로컬 커밋·스테이징을 지우지 않습니다. 로컬 작업도 없을 때 안내 전용 화면을 선택합니다. */
  if (submission.status === 'unavailable' && !facts.hasLocalWork) {
    return {
      type: 'auth-only',
      reason: submission.fork.reason ?? 'GitHub 원격 상태를 확인할 수 없습니다.',
      needsSignIn: Boolean(submission.fork.needsGitHubSignIn),
    };
  }
  if (!facts.hasTimeline) {
    return facts.needsOfficialSync ? { type: 'empty-sync' } : { type: 'empty-idle' };
  }
  return { type: 'timeline' };
}

/** GitHub를 읽지 못했을 때 그래프 위에 올릴 로그인 안내를 반환합니다. */
export function submissionAuthBanner(submission: RepositorySubmissionSnapshot):
  | {
      reason: string;
      needsSignIn: boolean;
    }
  | undefined {
  if (submission.status !== 'unavailable') {
    return undefined;
  }
  return {
    reason: submission.fork.reason ?? 'GitHub 원격 상태를 확인할 수 없습니다.',
    needsSignIn: Boolean(submission.fork.needsGitHubSignIn),
  };
}

/** 이력 조회 실패, 차단 사유, 로컬 main 대체 안내 문구를 모읍니다. */
export function submissionNoticeTexts(submission: RepositorySubmissionSnapshot): string[] {
  const notices: string[] = [];
  if (submission.localHistory?.status === 'unavailable') {
    notices.push(submission.localHistory.reason ?? '로컬 커밋 기록을 확인할 수 없습니다.');
  } else if (submission.localHistory?.usedLocalMainFallback) {
    notices.push(
      submission.localHistory.reason ?? '공식 remote가 없어 로컬 main 기준으로 커밋을 표시합니다.',
    );
  }
  if (submission.blockedReason) {
    notices.push(submission.blockedReason);
  }
  return notices;
}

/** 충돌·스테이징·풀이 외 변경 중 사용자에게 안내할 차단 파일을 고릅니다. */
export function blockingFilesModel(
  files: readonly BlockingTrackedFile[] | undefined,
): BlockingFilesModel | undefined {
  const displayed = (files ?? []).filter(
    (file) => file.state === 'conflict' || file.state === 'staged' || file.kind === 'other',
  );
  if (displayed.length === 0) {
    return undefined;
  }
  return {
    otherFiles: displayed.filter((file) => file.kind === 'other' && file.state !== 'conflict'),
    stagedSolutions: displayed.filter(
      (file) => file.kind === 'solution' && file.state === 'staged',
    ),
    conflicts: displayed.filter((file) => file.state === 'conflict'),
  };
}

/** 원격 쓰기 버튼을 busy·조회 실패·차단 상태로 막을지 판별합니다. */
export function remoteWriteDisabled(
  ui: UiState,
  facts: SubmissionGraphFacts,
  extra = false,
): boolean {
  return ui.busy || facts.remoteUnavailable || facts.blocked || extra;
}

/** PR 상태 배지에 쓸 짧은 문구를 반환합니다. */
export function pullRequestStatusLabel(status: PullRequestSnapshot['status']): string {
  switch (status) {
    case 'merged':
      return '병합 완료';
    case 'closed-unmerged':
      return '종료됨 · 미병합';
    default:
      return '검토 중';
  }
}

/** 타임라인에서 지금 가장 우선 수행해야 할 다음 제출 단계입니다. */
export type PrimarySubmissionStep = 'commit' | 'push' | 'pullRequest';

/** 현재 제출 상태에서 시각적으로 가장 강조할 다음 실행 단계를 선택합니다. */
export function nextPrimaryStep(
  submission: RepositorySubmissionSnapshot,
  facts: SubmissionGraphFacts,
): PrimarySubmissionStep {
  if (submission.stagedFiles.length > 0 && !facts.blocked && !facts.remoteUnavailable) {
    return 'commit';
  }
  if (facts.hasUnpushed && !facts.blocked && !facts.remoteUnavailable) {
    return 'push';
  }
  return 'pullRequest';
}

/** 원격 쓰기 버튼이 비활성화된 이유를 안내 문구로 반환합니다. */
function remoteWriteDisabledReason(
  submission: RepositorySubmissionSnapshot,
  facts: SubmissionGraphFacts,
  actionName: string,
): string | undefined {
  if (facts.remoteUnavailable) {
    return `GitHub 원격 상태를 확인한 뒤 ${actionName}할 수 있습니다.`;
  }
  if (facts.blocked) {
    return submission.blockedReason ?? '제출 차단 사유를 먼저 해결해 주세요.';
  }
  return undefined;
}

/** PR 열기 또는 작성 화면 버튼의 활성 조건을 계산합니다. */
export function pullRequestAction(
  submission: RepositorySubmissionSnapshot,
  facts: SubmissionGraphFacts,
  ui: UiState,
): GraphAction {
  const existing = facts.pullRequest;
  if (existing) {
    return {
      label: 'GitHub에서 열기',
      disabled: ui.busy,
    };
  }
  const disabled = remoteWriteDisabled(
    ui,
    facts,
    facts.hasUnpushed || submission.forkFiles.length === 0,
  );
  const title = facts.hasUnpushed
    ? '로컬 커밋을 origin에 먼저 push해 주세요.'
    : (remoteWriteDisabledReason(submission, facts, 'PR을 작성') ??
      (submission.forkFiles.length === 0
        ? 'origin에 반영된 풀이 파일이 있으면 PR을 만들 수 있습니다.'
        : undefined));
  return {
    label: 'PR 작성 화면 열기',
    disabled,
    title,
  };
}

/** origin push 버튼의 활성 조건을 계산합니다. */
export function pushAction(
  submission: RepositorySubmissionSnapshot,
  facts: SubmissionGraphFacts,
  ui: UiState,
): GraphAction {
  return {
    label: 'origin에 push',
    disabled: remoteWriteDisabled(ui, facts),
    title: remoteWriteDisabledReason(submission, facts, 'push'),
  };
}

/** 주차 커밋 버튼의 활성 조건을 계산합니다. */
export function commitAction(
  submission: RepositorySubmissionSnapshot,
  facts: SubmissionGraphFacts,
  ui: UiState,
): GraphAction {
  return {
    label: '이 주차 커밋',
    disabled: remoteWriteDisabled(ui, facts),
    title: remoteWriteDisabledReason(submission, facts, '커밋'),
  };
}

/** 빈 제출 화면의 포크 맞추기 버튼 활성 조건을 계산합니다. */
export function emptySyncAction(
  submission: RepositorySubmissionSnapshot,
  ui: UiState,
): GraphAction {
  return {
    label: '지금 맞추기',
    disabled: ui.busy || !submission.canSync,
    title: submission.canSync
      ? undefined
      : (submission.syncDisabledReason ?? DEFAULT_SYNC_DISABLED),
  };
}

/**
 * 제출 헤더의 새로고침·동기화·main 복귀 버튼 상태를 계산합니다.
 * 본문이 포크 맞추기 안내(empty-sync)를 보여줄 때는 같은 syncFork 버튼이 본문에 있으므로 헤더 동기화를 생략합니다.
 */
export function submissionHeaderActions(
  repository: RepositorySnapshot,
  ui: UiState,
): {
  refresh: HeaderAction;
  sync?: HeaderAction;
  returnToMain?: HeaderAction;
} {
  const submission = repository.submission;
  const rootUri = repository.rootUri;
  const showsEmptySync = submissionGraphLayout(submission).type === 'empty-sync';
  return {
    refresh: {
      label: '새로고침',
      disabled: ui.busy,
      title: 'GitHub의 PR·원격 브랜치 상태를 다시 확인합니다.',
      message: { type: 'refreshSubmission' },
    },
    sync: showsEmptySync
      ? undefined
      : {
          label: '포크 동기화',
          disabled: ui.busy || !submission?.canSync,
          title: submission?.canSync
            ? '공식 main 가져오기'
            : (submission?.syncDisabledReason ?? DEFAULT_SYNC_DISABLED),
          message: { type: 'syncFork', rootUri },
        },
    returnToMain: isWeekBranch(submission?.branch)
      ? {
          label: submission?.mergedCurrentBranch ? '다음 주차 준비' : 'main으로 돌아가 동기화',
          disabled:
            ui.busy ||
            Boolean(submission?.preparation && !submission.preparation.completed) ||
            !(submission?.mergedCurrentBranch || submission?.canReturnToMain),
          title: submission?.canReturnToMain
            ? undefined
            : (submission?.returnToMainDisabledReason ??
              'PR 병합과 깨끗한 주차 브랜치 상태를 먼저 확인해 주세요.'),
          message: {
            type: submission?.mergedCurrentBranch ? 'prepareNextWeek' : 'returnToMainAndSync',
            rootUri,
          },
        }
      : undefined,
  };
}

/** 주차 브랜치 이름인지 판별합니다. */
export function isWeekBranch(branch: string | undefined): boolean {
  return /^week-\d{2}$/.test(branch ?? '');
}

/** 선택한 제출 저장소를 찾고 없으면 검증된 포크 또는 첫 저장소를 고릅니다. */
export function resolveSubmissionRepository(
  repositories: readonly RepositorySnapshot[],
  selectedRootUri: string | undefined,
): RepositorySnapshot | undefined {
  return (
    repositories.find(({ rootUri }) => rootUri === selectedRootUri) ??
    repositories.find(({ submission }) => submission?.fork.status === 'verified') ??
    repositories[0]
  );
}

/**
 * 같은 주차를 가진 서로 다른 저장소의 입력을 분리하기 위해 URI와 주차를 NUL로 연결합니다.
 * 주차를 결정하지 못한 경우 unknown 슬롯을 사용하며 이 키는 Git 브랜치 이름이 아닙니다.
 */
export function commitMessageKey(rootUri: string, week: number | undefined): string {
  return `${rootUri}\u0000${week ?? 'unknown'}`;
}

/** 닉네임과 주차를 반영한 기본 커밋 메시지를 만듭니다. */
export function defaultCommitMessage(nickname: string, week: number | undefined): string {
  return week !== undefined ? submissionTitle(nickname, week) : `[${nickname}] Solutions`;
}
