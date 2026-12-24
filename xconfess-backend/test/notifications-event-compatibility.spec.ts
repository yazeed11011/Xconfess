import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseNotificationJobData } from '../src/notifications/notification-event-contract';

describe('notification event compatibility v1', () => {
  const fixture = JSON.parse(
    readFileSync(
      join(
        __dirname,
        'fixtures/notifications/events/notification.v1.json',
      ),
      'utf8',
    ),
  );
  const legacyFixture = JSON.parse(
    readFileSync(
      join(
        __dirname,
        'fixtures/notifications/events/notification.v0.json',
      ),
      'utf8',
    ),
  );

  it('accepts the supported v1 event and unknown optional fields', () => {
    const parsed = parseNotificationJobData({
      ...fixture,
      futureOptionalField: { source: 'newer-producer' },
    });

    expect(parsed).toMatchObject({
      version: 1,
      userId: 'fixture-user-1',
      type: 'comment_reply',
      futureOptionalField: { source: 'newer-producer' },
    });
  });

  it.each(['userId', 'type', 'title', 'message'])(
    'rejects a v1 event missing required field %s',
    (field) => {
      const event = { ...fixture };
      delete event[field];

      expect(() => parseNotificationJobData(event)).toThrow(
        `Notification event requires string field "${field}"`,
      );
    },
  );

  it('continues consuming the v0 notification-reference payload', () => {
    expect(parseNotificationJobData(legacyFixture)).toMatchObject({
      version: 0,
      userId: 'fixture-user-1',
      notificationId: 'fixture-notification-1',
    });
  });
});
