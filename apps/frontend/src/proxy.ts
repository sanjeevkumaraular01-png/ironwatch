import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// /c/<token>: a customer's console link, opened without an IronWatch account
// /invite/<token>: someone invited sets their password before they have one
// /s/<token>: a shared file from S3 Workspace, downloaded without an account
const PUBLIC_PATHS = ['/login', '/auth/ldap', '/c/', '/sso', '/invite/', '/s/'];
const AUTH_PATHS = ['/login'];

// Behind nginx, request.url carries the container's internal host:port. Build the
// redirect from the host the browser actually used so it lands on the public address.
function redirectTo(request: NextRequest, path: string) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0].trim() ??
    request.nextUrl.protocol.replace(':', '');
  const base = host ? `${proto}://${host}` : request.url;
  return NextResponse.redirect(new URL(path, base));
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Allow API routes and static files
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/static/') ||
    // The installable app's files: phones fetch them without the sign-in cookie
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js' ||
    pathname === '/offline.html' ||
    pathname.startsWith('/icons/')
  ) {
    return NextResponse.next();
  }

  const accessToken = request.cookies.get('access_token')?.value;
  const isPublicPath = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
  const isAuthPath = AUTH_PATHS.some((p) => pathname.startsWith(p));

  if (!accessToken && !isPublicPath) {
    return redirectTo(request, `/login?callbackUrl=${encodeURIComponent(pathname)}`);
  }

  if (accessToken && isAuthPath) {
    return redirectTo(request, '/dashboard');
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
