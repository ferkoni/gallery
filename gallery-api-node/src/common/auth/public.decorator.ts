import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC = 'isPublic';

// Rails' skip_before_action :authenticate_user!: the route needs no token.
export const Public = () => SetMetadata(IS_PUBLIC, true);
