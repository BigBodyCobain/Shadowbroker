import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SigintSendForm } from '@/components/map/panels/SigintPanels';

const ACK_KEY = 'sb_public_meshtastic_notice_ack';

function form(destination = '!11111111') {
  return <SigintSendForm destination={destination} source="meshtastic" />;
}

describe('public mesh notice', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it('collapses once acknowledged and can be read again', () => {
    render(form());
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Public mesh acknowledged')).toBeTruthy();
    fireEvent.click(screen.getByText('Read notice'));
    expect(screen.getByText('PUBLIC MESH NOTICE')).toBeTruthy();
  });

  it('is not asked again for another node', () => {
    const first = render(form('!11111111'));
    fireEvent.click(screen.getByRole('checkbox'));
    first.unmount();
    render(form('!22222222'));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Public mesh acknowledged')).toBeTruthy();
  });

  it('forgets the acknowledgement when unchecked', () => {
    render(form());
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText('Read notice'));
    fireEvent.click(screen.getByRole('checkbox'));
    expect(window.localStorage.getItem(ACK_KEY)).toBeNull();
  });
});
