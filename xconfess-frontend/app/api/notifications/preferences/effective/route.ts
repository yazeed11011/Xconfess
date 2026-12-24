import { NextRequest, NextResponse } from 'next/server';
import { createApiErrorResponse } from '@/lib/apiErrorHandler';
import {
  getSessionAuthorization,
  methodNotAllowedHandlers,
  resolveBackendRoute,
} from '@/app/lib/api/proxy';

async function forward(
  request: NextRequest,
  method: 'GET' | 'PUT',
) {
  try {
    const authorization =
      request.headers.get('authorization') ?? getSessionAuthorization(request);
    if (!authorization) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 });
    }

    const backend = resolveBackendRoute(
      request,
      '/notifications/preferences/effective',
    );
    const response = await fetch(backend.url, {
      method,
      headers: {
        Authorization: authorization,
        ...(method === 'PUT' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'PUT' ? { body: await request.text() } : {}),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      return createApiErrorResponse(result, {
        status: response.status,
        upstreamResponse: response,
        fallbackMessage: 'Failed to load effective notification preferences',
        route: `${method} /api/notifications/preferences/effective`,
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    return createApiErrorResponse(error, {
      status: 500,
      route: `${method} /api/notifications/preferences/effective`,
    });
  }
}

export async function GET(request: NextRequest) {
  return forward(request, 'GET');
}

export async function PUT(request: NextRequest) {
  return forward(request, 'PUT');
}

export const { POST, PATCH, DELETE } = methodNotAllowedHandlers(['GET', 'PUT']);
