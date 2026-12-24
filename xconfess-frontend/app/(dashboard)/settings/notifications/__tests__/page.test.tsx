import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import NotificationSettingsPage from '../page';

const toast = { success: jest.fn(), error: jest.fn() };
jest.mock('@/app/components/common/Toast', () => ({
  useGlobalToast: () => toast,
}));

const makePolicy = (emailEnabled = true) => {
  const channel = {
    inApp: { enabled: true, status: 'enabled' as const },
    email: {
      enabled: emailEnabled,
      status: emailEnabled ? ('enabled' as const) : ('unverified' as const),
    },
    push: { enabled: false, status: 'unverified' as const },
  };
  const preferences = {
    reactions: { inApp: true, email: true, push: true },
    comments: { inApp: true, email: true, push: true },
    mentions: { inApp: true, email: true, push: true },
    tips: { inApp: true, email: true, push: true },
    reports: { inApp: true, email: true, push: true },
    system: { inApp: true, email: true, push: true },
    enableQuietHours: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '08:00',
    timezone: null,
  };
  return {
    preferences,
    effective: {
      categories: {
        reactions: channel,
        comments: channel,
        mentions: channel,
        tips: channel,
        reports: channel,
        system: channel,
      },
      quietHours: {
        enabled: false,
        start: '22:00',
        end: '08:00',
        timezone: null,
      },
    },
  };
};

let serverPolicy: ReturnType<typeof makePolicy>;
let saveResponse: Response;

beforeEach(() => {
  jest.clearAllMocks();
  serverPolicy = makePolicy();
  saveResponse = new Response(JSON.stringify(serverPolicy), { status: 200 });
  global.fetch = jest.fn(async (_input, init) => {
    if (init?.method === 'PUT') return saveResponse;
    return new Response(JSON.stringify(serverPolicy), { status: 200 });
  }) as jest.Mock;
});

describe('Notification settings page', () => {
  it('renders only server-confirmed policy and accessible edit links', async () => {
    render(<NotificationSettingsPage />);

    expect(await screen.findByText(/Confirmed server policy/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Effective delivery' })).toHaveTextContent(
      /Reactions\s*:\s*In-App on, Email on, Push unverified/,
    );
    expect(
      screen.getByRole('link', { name: 'Edit Reactions notification settings' }),
    ).toHaveAttribute('href', '#category-reactions');
    expect(screen.getByRole('button', { name: 'Comments Email' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('distinguishes a disabled channel from an unverified channel', async () => {
    serverPolicy.effective.categories.reactions.email = {
      enabled: false,
      status: 'disabled',
    };
    render(<NotificationSettingsPage />);

    await screen.findByText(/Confirmed server policy/);
    expect(screen.getByRole('region', { name: 'Effective delivery' })).toHaveTextContent(
      /Reactions\s*:\s*In-App on, Email off, Push unverified/,
    );
  });

  it('does not present unsaved changes as effective, then adopts confirmed server state', async () => {
    render(<NotificationSettingsPage />);
    await screen.findByText(/Confirmed server policy/);
    fireEvent.click(screen.getByRole('button', { name: 'Reactions Email' }));
    expect(screen.getByRole('region', { name: 'Effective delivery' })).toHaveTextContent(
      /Reactions\s*:\s*In-App on, Email on, Push unverified/,
    );

    saveResponse = new Response(JSON.stringify(makePolicy(false)), { status: 200 });
    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));

    await waitFor(() => {
      expect(
        screen.getByRole('region', { name: 'Effective delivery' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Effective delivery' })).toHaveTextContent(
        /Reactions\s*:\s*In-App on, Email unverified, Push unverified/,
      );
    });
  });

  it('keeps the previous confirmed summary when saving fails', async () => {
    render(<NotificationSettingsPage />);
    await screen.findByText(/Confirmed server policy/);
    fireEvent.click(screen.getByRole('button', { name: 'Reactions Email' }));
    saveResponse = new Response(JSON.stringify({ message: 'Save failed' }), {
      status: 500,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(
      screen.getByRole('region', { name: 'Effective delivery' }),
    ).toHaveTextContent(/Reactions\s*:\s*In-App on, Email on, Push unverified/);
  });

  it('requests bounded owner-scoped cleanup and reports the fresh unread count', async () => {
    global.fetch = jest.fn(async (_input, init) => {
      if (init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({ removedCount: 2, unreadCount: 1, hasMore: true }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(serverPolicy), { status: 200 });
    }) as jest.Mock;
    render(<NotificationSettingsPage />);
    await screen.findByText(/Confirmed server policy/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm clear history' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        '2 notifications cleared. 1 unread remain.',
      );
    });
    expect(global.fetch).toHaveBeenLastCalledWith(
      '/api/notifications/history?retentionDays=90&limit=50',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});
