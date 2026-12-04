import type { TelemetrySettingsSnapshot } from '../../shared/contracts';
import { actionButton } from '../components/controls';
import { element } from '../components/dom';
import type { ViewContext } from '../state/viewTypes';

/** 입력 중인 닉네임과 선택 언어에 맞는 풀이 파일명 예시 문구를 반환합니다. */
function filenamePreview(
  nickname: string,
  languageId: string,
  languages: ViewContext['state']['languages'],
): string {
  const trimmed = nickname.trim() || 'study-user';
  const extension = languages.find(({ id }) => id === languageId)?.extension ?? 'py';
  return `파일명 예시: two-sum/${trimmed}.${extension} (대소문자 구분)`;
}

/**
 * 호스트 스냅샷으로 설정 폼을 초기화하고 제출 시 saveSettings 메시지를 보냅니다.
 * 닉네임이 없으면 항상 펼치고, 설정된 뒤에는 현재 값을 요약한 접힌 패널로 보여 줍니다.
 * 펼침 여부는 ui.settingsOpen에 보관해 상태 갱신으로 다시 그려도 유지하며 저장 완료 후 접습니다.
 * 실제 설정 검증·저장·저장소 재탐색은 호스트가 담당하며, ui.busy는 입력·버튼의 진행 표시용입니다.
 */
export function renderSettings({ state, ui, post }: ViewContext): HTMLElement {
  const panel = element('details', 'settings-panel');
  const language = state.languages.find(({ id }) => id === state.preferredLanguage);
  panel.append(
    element(
      'summary',
      'settings-summary',
      state.nickname
        ? `설정 · ${state.nickname} · ${language?.label ?? state.preferredLanguage}`
        : '설정',
    ),
  );
  panel.open = !state.nickname || Boolean(ui.settingsOpen);
  panel.addEventListener('toggle', () => {
    ui.settingsOpen = panel.open;
  });

  const form = element('form', 'settings-card');
  form.setAttribute('aria-label', '풀이 설정');

  const nicknameLabel = element('label', 'field-label', '닉네임');
  nicknameLabel.htmlFor = 'nickname';
  const nicknameInput = element('input', 'text-input');
  nicknameInput.id = 'nickname';
  nicknameInput.name = 'nickname';
  nicknameInput.required = true;
  nicknameInput.pattern = '[A-Za-z0-9-]+';
  nicknameInput.placeholder = '예: study-user';
  nicknameInput.title = '영문, 숫자, 하이픈만 사용할 수 있습니다.';
  nicknameInput.value = state.nickname;
  nicknameInput.autocomplete = 'off';

  const languageLabel = element('label', 'field-label', '기본 언어');
  languageLabel.htmlFor = 'preferred-language';
  const languageSelect = element('select', 'select-input');
  languageSelect.id = 'preferred-language';
  languageSelect.name = 'preferredLanguage';
  for (const item of state.languages) {
    const option = element('option', undefined, `${item.label} (.${item.extension})`);
    option.value = item.id;
    option.selected = item.id === state.preferredLanguage;
    languageSelect.append(option);
  }

  const preview = element(
    'p',
    'settings-preview',
    filenamePreview(nicknameInput.value, languageSelect.value, state.languages),
  );
  /** 입력 중인 닉네임·언어에 따라 파일명 예시를 즉시 갱신합니다. */
  const updatePreview = () => {
    preview.textContent = filenamePreview(
      nicknameInput.value,
      languageSelect.value,
      state.languages,
    );
  };
  nicknameInput.addEventListener('input', updatePreview);
  languageSelect.addEventListener('change', updatePreview);

  const applyButton = actionButton({
    className: 'primary-button',
    label: ui.busy ? '적용 중…' : '적용',
    type: 'submit',
    disabled: ui.busy,
  });

  form.append(nicknameLabel, nicknameInput, languageLabel, languageSelect, preview, applyButton);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }
    ui.pendingSettingsClose = true;
    post({
      type: 'saveSettings',
      nickname: nicknameInput.value,
      preferredLanguage: languageSelect.value,
    });
  });

  const extras = element('div', 'settings-extras');
  const pythonButton = actionButton({
    className: 'secondary-button settings-link-button',
    label: 'Python 실행 경로 설정',
    title: 'VS Code 설정에서 leetcodeStudyHelper.pythonExecutable을 엽니다.',
    onClick: () => post({ type: 'openPythonSettings' }),
  });
  extras.append(renderTelemetrySettings({ state, ui, post }), pythonButton);
  panel.append(form, extras);
  return panel;
}

/** 동의했지만 수집할 수 없는 이유만 짧은 툴팁·접근성 설명으로 제공합니다. */
function telemetryUnavailableReason(state: TelemetrySettingsSnapshot): string {
  if (!state.enabled || state.effectiveEnabled) return '';
  switch (state.disabledReason) {
    case 'vscode':
      return 'VS Code 통계 설정이 꺼져 있습니다.';
    case 'development':
      return '개발·테스트에서는 수집하지 않습니다.';
    case 'storage':
      return '설치 ID 저장 실패로 수집하지 않습니다.';
    default:
      return '현재 수집하지 않습니다.';
  }
}

/** 닉네임 검증·적용 버튼과 독립적으로 즉시 저장되는 사용 통계 동의 영역을 만듭니다. */
function renderTelemetrySettings({ state, post }: ViewContext): HTMLElement {
  const section = element('section', 'telemetry-settings');
  section.setAttribute('aria-label', '사용 통계 설정');
  const label = element('label', 'telemetry-label');
  label.htmlFor = 'telemetry-enabled';
  const checkbox = element('input', 'telemetry-checkbox');
  checkbox.type = 'checkbox';
  checkbox.id = 'telemetry-enabled';
  checkbox.addEventListener('change', () => {
    post({ type: 'setTelemetryEnabled', enabled: checkbox.checked });
  });
  label.append(checkbox, element('span', undefined, '사용 통계'));
  const hint = element(
    'span',
    'telemetry-hint',
    '익명 기능 사용 기록만 수집하며 즉시 저장됩니다. (코드·닉네임 제외)',
  );
  section.append(label, hint);
  updateTelemetrySettings(section, state.telemetry ?? { enabled: false, effectiveEnabled: false });
  return section;
}

/** 체크박스와 짧은 수집 불가 설명만 갱신해 작성 중인 폼과 화면을 보존합니다. */
export function updateTelemetrySettings(root: HTMLElement, state: TelemetrySettingsSnapshot): void {
  const checkbox = root.querySelector<HTMLInputElement>('#telemetry-enabled');
  if (!checkbox) return;
  checkbox.checked = state.enabled;
  const reason = telemetryUnavailableReason(state);
  checkbox.title = reason;
  const label = checkbox.closest('label');
  if (label) label.title = reason;
  if (reason) {
    checkbox.setAttribute('aria-description', reason);
  } else {
    checkbox.removeAttribute('aria-description');
  }
}

/** 적용 버튼만 부분 갱신해 진행 중에도 닉네임·언어·동의 체크박스의 DOM을 유지합니다. */
export function updateSettingsBusy(root: HTMLElement, busy: boolean): void {
  const apply = root.querySelector<HTMLButtonElement>('.settings-card button[type="submit"]');
  if (!apply) return;
  apply.disabled = busy;
  apply.textContent = busy ? '적용 중…' : '적용';
}

/** 설정 저장 완료 후 패널이 열려 있으면 닫고 상태를 동기화합니다. */
export function closeSettingsPanel(root: HTMLElement): void {
  const panel = root.querySelector<HTMLDetailsElement>('.settings-panel');
  if (panel) {
    panel.open = false;
  }
}
