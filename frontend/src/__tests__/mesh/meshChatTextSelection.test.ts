import { afterEach, describe, expect, it } from 'vitest';
import { selectsTextWithin } from '@/components/MeshChat/utils';

function select(node: Node, start: number, end: number): Selection {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

describe('selectsTextWithin', () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    document.body.innerHTML = '';
  });

  function setup() {
    document.body.innerHTML = '<div id="panel"><p>hello mesh</p></div><p id="other">elsewhere</p>';
    return {
      panel: document.getElementById('panel')!,
      message: document.querySelector('#panel p')!.firstChild!,
      other: document.getElementById('other')!.firstChild!,
    };
  }

  it('is true while message text in the panel is highlighted', () => {
    const { panel, message } = setup();
    expect(selectsTextWithin(select(message, 0, 5), panel)).toBe(true);
  });

  it('is false for a plain click, so the input still takes focus', () => {
    const { panel, message } = setup();
    expect(selectsTextWithin(select(message, 3, 3), panel)).toBe(false);
    expect(selectsTextWithin(null, panel)).toBe(false);
  });

  it('ignores text highlighted outside the panel', () => {
    const { panel, other } = setup();
    expect(selectsTextWithin(select(other, 0, 4), panel)).toBe(false);
  });
});
