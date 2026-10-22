import { SetMetadata } from '@nestjs/common';

export const PORTAL_ROUTE_KEY = 'portalRoute';

/**
 * Marks a route customer-portal users (role CUSTOMER) may call. Every other route refuses them,
 * so a new endpoint is closed to customers unless someone opens it on purpose.
 */
export const PortalRoute = () => SetMetadata(PORTAL_ROUTE_KEY, true);
