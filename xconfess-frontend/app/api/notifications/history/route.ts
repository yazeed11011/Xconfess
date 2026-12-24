import { NextRequest, NextResponse } from 'next/server';
import { createApiErrorResponse } from '@/lib/apiErrorHandler';
import {
  getSessionAuthorization,
  methodNotAllowedHandlers,
  resolveBackendRoute,
} from '@/app/lib/api/proxy';

export async function DELETE(request: NextRequest) {
  try {
    const authorization =
      request.headers.get('authorization') ?? getSessionAuthorization(request);
    if (!authorization) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 });
    }

    const query = request.nextUrl.searchParams.toString();
    const backend = resolveBackendRoute(
      request,
      `/notifications/history${query ? `?${query}` : ''}`,
    );
    const response = await fetch(backend.url, {
      method: 'DELETE',
      headers: { Authorization: authorization },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      return createApiErrorResponse(result, {
        status: response.status,
        upstreamResponse: response,
        fallbackMessage: 'Failed to clear notification history',
        route: 'DELETE /api/notifications/history',
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    return createApiErrorResponse(error, {
      status: 500,
      route: 'DELETE /api/notifications/history',
    });
  }
}

export const { GET, POST, PUT, PATCH } = methodNotAllowedHandlers(['DELETE']);
