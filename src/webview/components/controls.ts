import { element } from './dom';
import { setButtonTooltip, stageIcon } from './icons';

/** 공통 버튼의 표시·비활성·접근성 속성과 클릭 동작을 묶습니다. */
export interface ActionButtonOptions {
  className?: string;
  label?: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  title?: string;
  tooltip?: string;
  ariaLabel?: string;
  ariaControls?: string;
  role?: string;
  stopPropagation?: boolean;
  onClick?: (event: MouseEvent) => void;
}

/**
 * 버튼의 기본 type을 button으로 지정해 폼 내부에서 의도치 않은 submit을 막습니다.
 * disabled는 네이티브 속성으로 반영하고 stopPropagation은 카드 내부 버튼의 이벤트 전파를 막습니다.
 * DOM만 생성하며 호스트 명령 검증이나 비동기 작업 상태 관리는 호출자가 담당합니다.
 */
export function actionButton(options: ActionButtonOptions): HTMLButtonElement {
  const button = element('button', options.className, options.label);
  button.type = options.type ?? 'button';
  button.disabled = Boolean(options.disabled);
  if (options.title) {
    button.title = options.title;
  }
  if (options.tooltip) {
    setButtonTooltip(button, options.tooltip);
  }
  if (options.ariaLabel) {
    button.setAttribute('aria-label', options.ariaLabel);
  }
  if (options.ariaControls) {
    button.setAttribute('aria-controls', options.ariaControls);
  }
  if (options.role) {
    button.setAttribute('role', options.role);
  }
  if (options.onClick) {
    button.addEventListener('click', (event) => {
      if (options.stopPropagation) {
        event.stopPropagation();
      }
      options.onClick?.(event);
    });
  }
  return button;
}

/** 토글 그룹의 한 항목 값과 표시 문구, 비활성 상태를 나타냅니다. */
export interface ToggleOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
  role?: string;
  ariaControls?: string;
}

/** 선택 값에 맞춰 active 클래스와 탭 키보드 이동을 지원하는 버튼 그룹을 만듭니다. */
export function toggleGroup<T extends string>(options: {
  options: readonly ToggleOption<T>[];
  value: T;
  ariaLabel: string;
  groupClass: string;
  buttonClass: string;
  groupRole?: string;
  selectedAttribute?: 'aria-pressed' | 'aria-selected';
  onSelect: (value: T) => void;
}): HTMLElement {
  const selectedAttribute = options.selectedAttribute ?? 'aria-pressed';
  const isTablist = options.groupRole === 'tablist';
  const group = element('div', options.groupClass);
  group.setAttribute('role', options.groupRole ?? 'group');
  group.setAttribute('aria-label', options.ariaLabel);
  const buttons: HTMLButtonElement[] = [];

  for (const option of options.options) {
    const selected = option.value === options.value;
    const button = actionButton({
      className: `${options.buttonClass}${selected ? ' active' : ''}`,
      label: option.label,
      disabled: option.disabled,
      title: option.title,
      role: option.role,
      ariaControls: option.ariaControls,
      onClick: () => {
        for (const tab of buttons) {
          const active = tab === button;
          tab.classList.toggle('active', active);
          tab.setAttribute(selectedAttribute, String(active));
          if (isTablist) {
            tab.tabIndex = active ? 0 : -1;
          }
        }
        options.onSelect(option.value);
      },
    });
    button.dataset.value = option.value;
    button.setAttribute(selectedAttribute, String(selected));
    if (isTablist) {
      button.tabIndex = selected ? 0 : -1;
    }
    buttons.push(button);
    group.append(button);
  }

  if (isTablist) {
    group.addEventListener('keydown', (event) => {
      const enabled = buttons.filter((button) => !button.disabled);
      if (enabled.length === 0) {
        return;
      }
      const currentIndex = enabled.indexOf(event.target as HTMLButtonElement);
      if (currentIndex === -1) {
        return;
      }
      let nextIndex = -1;
      if (event.key === 'ArrowRight') {
        nextIndex = (currentIndex + 1) % enabled.length;
      } else if (event.key === 'ArrowLeft') {
        nextIndex = (currentIndex - 1 + enabled.length) % enabled.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = enabled.length - 1;
      }
      if (nextIndex !== -1) {
        event.preventDefault();
        const target = enabled[nextIndex]!;
        target.focus();
        target.click();
      }
    });
  }
  return group;
}

/** 파일 목록의 열기·스테이징 해제 상호작용 옵션입니다. */
export interface FileListOptions {
  disabled?: boolean;
  onOpen?: (uri: string) => void;
  onUnstage?: (uri: string) => void;
}

/** 제출 파일의 저장소 상대 경로를 목록 요소로 표시하며 필요 시 열기·해제 버튼을 제공합니다. */
export function renderFileList(
  files: readonly { relativePath: string; uri?: string }[],
  options: FileListOptions = {},
): HTMLElement {
  const list = element('ul', 'submission-file-list');
  for (const file of files) {
    const uri = file.uri;
    if (uri && (options.onOpen || options.onUnstage)) {
      const item = element('li', 'submission-file submission-file-interactive');
      if (options.onOpen) {
        const openButton = actionButton({
          className: 'submission-file-link',
          label: file.relativePath,
          title: `${file.relativePath} 열기`,
          ariaLabel: `${file.relativePath} 열기`,
          disabled: options.disabled,
          onClick: () => options.onOpen?.(uri),
        });
        item.append(openButton);
      } else {
        const text = element('span', 'submission-file-path', file.relativePath);
        text.title = file.relativePath;
        item.append(text);
      }
      if (options.onUnstage) {
        const unstageButton = actionButton({
          className: 'submission-file-unstage',
          ariaLabel: `${file.relativePath} 커밋에서 빼기`,
          tooltip: '커밋에서 빼기',
          disabled: options.disabled,
          onClick: () => options.onUnstage?.(uri),
        });
        unstageButton.append(stageIcon('remove'));
        item.append(unstageButton);
      }
      list.append(item);
    } else {
      const item = element('li', 'submission-file', file.relativePath);
      item.title = file.relativePath;
      list.append(item);
    }
  }
  return list;
}

/** 풀이 외 파일 경로를 접을 수 있는 목록으로 표시하고 열림 상태를 선택적으로 보존합니다. */
export function pathDetails(
  summary: string,
  paths: readonly string[],
  options?: { open?: boolean; onToggle?: (open: boolean) => void },
): HTMLElement {
  const warning = element('details', 'submission-other-files');
  if (options?.open) {
    warning.open = true;
  }
  if (options?.onToggle) {
    warning.addEventListener('toggle', () => options.onToggle?.(warning.open));
  }
  warning.append(
    element('summary', undefined, summary),
    renderFileList(paths.map((relativePath) => ({ relativePath }))),
  );
  return warning;
}
