import type {
  ExtensionSnapshot,
  ProblemSnapshot,
  RepositorySnapshot,
  SolutionFileSnapshot,
} from '../../shared/contracts';
import { weekLabel } from '../../shared/studyWeek';

/** 문제 목록에서 전체·완료·미완료 여부를 선택하는 필터입니다. */
export type StatusFilter = 'all' | 'completed' | 'incomplete';
/** 문제 목록을 주차 또는 난이도로 묶는 표시 방식입니다. */
export type GroupingMode = 'week' | 'difficulty';

/** 문제 목록 검색·상태 필터·미푸시 필터를 적용할 조건입니다. */
interface ProblemVisibilityOptions {
  query: string;
  filter: StatusFilter;
  unpushedOnly: boolean;
}

/** 목록의 그룹 제목과 그 그룹에 표시할 문제 목록입니다. */
export interface ProblemGroup {
  label: string;
  problems: ProblemSnapshot[];
  kind?: string;
}

/** 하이픈으로 구분된 slug를 공백과 단어 첫 글자 대문자를 사용한 제목으로 바꿉니다. */
export function formatProblemTitle(slug: string): string {
  const words = slug.replace(/-+/g, ' ').trim();
  return words.replace(
    /(^|\s)([a-z])/g,
    (_, prefix: string, letter: string) => `${prefix}${letter.toLocaleUpperCase()}`,
  );
}

/** 난이도에 대응하는 CSS 클래스 이름을 반환합니다. */
export function difficultyClass(difficulty: string): string {
  const normalized = difficulty.toLocaleLowerCase();
  return ['easy', 'medium', 'hard'].includes(normalized) ? normalized : 'unknown';
}

/** 난이도에 대응하는 화면 표시 문구를 반환합니다. */
export function difficultyLabel(difficulty: string): string {
  switch (difficultyClass(difficulty)) {
    case 'easy':
      return '쉬움';
    case 'medium':
      return '보통';
    case 'hard':
      return '어려움';
    default:
      return '알 수 없음';
  }
}

/**
 * 기본 언어 확장자의 풀이만 반환합니다. 다른 언어 풀이로 대체하지 않으므로
 * 언어를 바꾸면 그 언어로 아직 풀지 않은 문제는 미완료로 표시됩니다.
 */
export function preferredSolution(
  problem: ProblemSnapshot,
  state: ExtensionSnapshot,
): ProblemSnapshot['solutions'][number] | undefined {
  const preferredExtension = state.languages.find(
    ({ id }) => id === state.preferredLanguage,
  )?.extension;
  if (!preferredExtension) {
    return undefined;
  }
  return problem.solutions.find(({ name }) => name.endsWith(`.${preferredExtension}`));
}

/**
 * 카드에 표시되는 상태와 같은 기준으로 아직 origin에 올라가지 않은 풀이인지 판별합니다.
 * 제출 상태가 확인된 포크에서는 작성 중·커밋 준비·추가 수정·push 필요를 미푸시로 보고,
 * 그 밖에는 현재 브랜치 upstream 기준의 gitStatus를 사용합니다.
 */
export function isUnpushed(solution: SolutionFileSnapshot): boolean {
  switch (solution.submissionStatus) {
    case 'working':
    case 'staged':
    case 'staged-outdated':
    case 'push-needed':
      return true;
    case undefined:
    case 'unknown':
      return solution.gitStatus === 'unpushed';
    default:
      return false;
  }
}

/** 문제 목록의 검색·필터가 기본값과 다른지 확인합니다. */
export function hasActiveFilters(options: ProblemVisibilityOptions): boolean {
  return options.query.trim().length > 0 || options.filter !== 'all' || options.unpushedOnly;
}

/** 주어진 문제 목록에서 기본 언어 기준 완료 개수와 전체 개수를 계산합니다. */
export function problemProgress(
  problems: readonly ProblemSnapshot[],
  state: ExtensionSnapshot,
): { completed: number; total: number } {
  let completed = 0;
  for (const problem of problems) {
    if (preferredSolution(problem, state)) {
      completed += 1;
    }
  }
  return { completed, total: problems.length };
}

/**
 * 검색·완료·미푸시 조건을 교집합으로 적용하며 입력 목록을 변경하지 않습니다.
 * 완료 여부와 미푸시 판단은 모두 선호 언어 풀이를 기준으로 합니다.
 * 검색 대상은 slug·표시 제목·난이도·주차·분류(카테고리·Blind 75·의도된 접근법)입니다.
 */
export function visibleProblems(
  repository: RepositorySnapshot,
  state: ExtensionSnapshot,
  options: ProblemVisibilityOptions,
): ProblemSnapshot[] {
  const needle = options.query.trim().toLocaleLowerCase();
  return repository.problems.filter((problem) => {
    const solution = preferredSolution(problem, state);
    const matchesFilter =
      options.filter === 'all' ||
      (options.filter === 'completed' && solution !== undefined) ||
      (options.filter === 'incomplete' && solution === undefined);
    const matchesPushStatus = !options.unpushedOnly || (solution ? isUnpushed(solution) : false);
    if (!matchesFilter || !matchesPushStatus || !needle) {
      return matchesFilter && matchesPushStatus;
    }
    const week = problem.week === undefined ? '' : weekLabel(problem.week);
    return [
      problem.slug,
      formatProblemTitle(problem.slug),
      difficultyLabel(problem.difficulty),
      week,
      ...problem.categories,
      ...problem.blindCategories,
      problem.intendedApproach ?? '',
    ]
      .join(' ')
      .toLocaleLowerCase()
      .includes(needle);
  });
}

/** 주차 또는 난이도로 문제를 묶고 각 그룹을 표시 순서에 맞게 정렬합니다. */
export function groupProblems(problems: ProblemSnapshot[], grouping: GroupingMode): ProblemGroup[] {
  return grouping === 'week' ? groupByWeek(problems) : groupByDifficulty(problems);
}

/** 문제 정렬에 사용할 난이도 순서를 반환합니다. */
function difficultyOrder(problem: ProblemSnapshot): number {
  switch (difficultyClass(problem.difficulty)) {
    case 'easy':
      return 0;
    case 'medium':
      return 1;
    case 'hard':
      return 2;
    default:
      return 3;
  }
}

/** 전달받은 배열을 난이도 순서와 slug 순서로 제자리 정렬해 반환합니다. */
function sortByDifficulty(problems: ProblemSnapshot[]): ProblemSnapshot[] {
  return problems.sort(
    (left, right) =>
      difficultyOrder(left) - difficultyOrder(right) || left.slug.localeCompare(right.slug),
  );
}

/** 문제를 주차별로 묶고 각 그룹의 문제를 난이도 순서로 정렬합니다. */
function groupByWeek(problems: ProblemSnapshot[]): ProblemGroup[] {
  const scheduled = new Map<number, ProblemSnapshot[]>();
  const unscheduled: ProblemSnapshot[] = [];
  for (const problem of problems) {
    if (problem.week === undefined) {
      unscheduled.push(problem);
    } else {
      const weekProblems = scheduled.get(problem.week) ?? [];
      weekProblems.push(problem);
      scheduled.set(problem.week, weekProblems);
    }
  }

  const groups = [...scheduled.entries()]
    .sort(([left], [right]) => left - right)
    .map(([week, weekProblems]) => ({
      label: weekLabel(week),
      problems: sortByDifficulty(weekProblems),
    }));
  if (unscheduled.length > 0) {
    groups.push({ label: '주차 미지정', problems: sortByDifficulty(unscheduled) });
  }
  return groups;
}

/** 문제를 난이도별로 묶어 표시 순서대로 반환합니다. */
function groupByDifficulty(problems: ProblemSnapshot[]): ProblemGroup[] {
  const groups = new Map<string, ProblemSnapshot[]>();
  for (const problem of problems) {
    const key = difficultyClass(problem.difficulty);
    const difficultyProblems = groups.get(key) ?? [];
    difficultyProblems.push(problem);
    groups.set(key, difficultyProblems);
  }
  return (
    [
      ['easy', '쉬움'],
      ['medium', '보통'],
      ['hard', '어려움'],
      ['unknown', '알 수 없음'],
    ] as const
  )
    .map(([key, label]) => ({ label, problems: groups.get(key) ?? [], kind: key }))
    .filter(({ problems: difficultyProblems }) => difficultyProblems.length > 0);
}
