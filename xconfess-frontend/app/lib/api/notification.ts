// lib/api/notification.ts

import apiClient from "./client";
import {
  NotificationFilter,
  PaginatedNotifications,
  NotificationPreferences,
  parsePaginatedNotifications,
} from "@/app/types/notifications";

export interface NotificationDeliveryReceipt {
  state: "queued" | "delivered" | "failed" | "suppressed" | "not_requested";
  updatedAt: string | null;
}

class NotificationAPIClient {
  async getNotifications(filter?: NotificationFilter): Promise<PaginatedNotifications> {
    const params = new URLSearchParams();
    if (filter?.type) params.append("type", filter.type);
    if (filter?.isRead !== undefined) params.append("isRead", String(filter.isRead));
    params.append("page", String(filter?.page || 1));
    params.append("limit", String(filter?.limit || 20));

    // Notice we skip the /api prefix because apiClient's baseURL handles it
    const response = await apiClient.get<unknown>(`/notifications?${params.toString()}`);
    return parsePaginatedNotifications(response.data);
  }

  async markAsRead(id: string): Promise<void> {
    await apiClient.patch(`/notifications/${id}/read`);
  }

  async markAllAsRead(): Promise<void> {
    await apiClient.patch("/notifications/read-all");
  }

  async getPreferences(): Promise<NotificationPreferences> {
    const response = await apiClient.get<NotificationPreferences>("/notifications/preferences");
    return response.data;
  }

  async updatePreferences(preferences: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
    const response = await apiClient.put<NotificationPreferences>("/notifications/preferences", preferences);
    return response.data;
  }

  async getDeliveryStatus(notificationId: string): Promise<NotificationDeliveryReceipt> {
    const response = await apiClient.get<NotificationDeliveryReceipt>(
      `/notifications/${encodeURIComponent(notificationId)}/delivery-status`,
    );
    return response.data;
  }
}

export const notificationAPI = new NotificationAPIClient();
