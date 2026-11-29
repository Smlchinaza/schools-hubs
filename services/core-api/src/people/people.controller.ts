import { Controller, Get, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { TenantContextService } from "../tenant/tenant-context.service";

@Controller("api/v1/people")
@UseGuards(AuthGuard, RolesGuard)
@Roles("SCHOOL_ADMIN")
export class PeopleController {
  constructor(private readonly tenantContext: TenantContextService) {}

  @Get("teachers")
  async listTeachers() {
    return this.tenantContext.client.teacher.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
      },
      orderBy: { name: "asc" },
    });
  }
}
