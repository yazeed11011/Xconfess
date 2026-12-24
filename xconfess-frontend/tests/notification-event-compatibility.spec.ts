import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseNotificationEvent,
  parsePaginatedNotifications,
} from "@/app/types/notifications";

describe("notification event compatibility v1", () => {
  const fixture = JSON.parse(
    readFileSync(
      join(__dirname, "fixtures/notifications/events/notification.v1.json"),
      "utf8",
    ),
  );

  it("accepts v1 notification shapes with unknown optional fields", () => {
    expect(
      parseNotificationEvent({
        ...fixture,
        futureOptionalField: "supported by a newer producer",
      }),
    ).toMatchObject({
      type: "comment_reply",
      futureOptionalField: "supported by a newer producer",
    });
  });

  it.each(["id", "userId", "type", "title", "message", "createdAt"])(
    "fails explicitly when required field %s is missing",
    (field) => {
      const event = { ...fixture };
      delete event[field];
      expect(() => parseNotificationEvent(event)).toThrow(
        `Notification event requires string field "${field}"`,
      );
    },
  );

  it("accepts the older paginated response without newer pagination fields", () => {
    const response = parsePaginatedNotifications({
      notifications: [fixture],
      total: 1,
      unreadCount: 1,
      optionalFromNewServer: true,
    });
    expect(response.page).toBe(1);
    expect(response.totalPages).toBe(1);
  });
});
