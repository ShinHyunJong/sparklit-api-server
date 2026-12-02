import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { CreateGuestDto, LinkGuestDto, UpdateGuestDto } from './dto/guest.dto';
import {
  UpdateGuestSettingsDto,
  VerifyPasswordDto,
} from './dto/guest-group.dto';
import { GuestGroupService } from './guest-group.service';
import { GuestService } from './guest/guest.service';

@Controller('invitation')
export class GuestGroupController {
  constructor(
    private readonly guestGroupService: GuestGroupService,
    private readonly guestService: GuestService,
  ) {}

  // ─── Public: verify password ───

  @Post(':uniqueId/verify-password')
  verifyPassword(
    @Param('uniqueId') uniqueId: string,
    @Body() body: VerifyPasswordDto,
  ) {
    return this.guestGroupService.verifyPassword(
      uniqueId,
      body.password,
      body.name,
    );
  }

  // ─── Authenticated: guest settings ───

  @Put(':uniqueId/guest-settings')
  @UseGuards(JwtAuthGuard)
  updateGuestSettings(
    @Param('uniqueId') uniqueId: string,
    @Body() body: UpdateGuestSettingsDto,
    @Req() req,
  ) {
    return this.guestGroupService.updateGuestSettings(
      uniqueId,
      req.user.id,
      body,
    );
  }

  // ─── Authenticated: guests of the wedding ───

  @Get(':uniqueId/guest-groups')
  @UseGuards(JwtAuthGuard)
  getGuests(@Param('uniqueId') uniqueId: string, @Req() req) {
    return this.guestService.list(uniqueId, req.user.id);
  }

  @Post(':uniqueId/guest-groups')
  @UseGuards(JwtAuthGuard)
  createGuest(
    @Param('uniqueId') uniqueId: string,
    @Body() body: CreateGuestDto,
    @Req() req,
  ) {
    return this.guestService.create(uniqueId, req.user.id, body);
  }

  @Put(':uniqueId/guest-groups/:id')
  @UseGuards(JwtAuthGuard)
  updateGuest(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Body() body: UpdateGuestDto,
    @Req() req,
  ) {
    return this.guestService.update(uniqueId, req.user.id, Number(id), body);
  }

  @Delete(':uniqueId/guest-groups/:id')
  @UseGuards(JwtAuthGuard)
  deleteGuest(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Req() req,
  ) {
    return this.guestService.remove(uniqueId, req.user.id, Number(id));
  }

  @Put(':uniqueId/guest-groups/:id/link-rsvp')
  @UseGuards(JwtAuthGuard)
  linkRsvp(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Body() body: LinkGuestDto,
    @Req() req,
  ) {
    return this.guestService.link(uniqueId, req.user.id, Number(id), body);
  }

  @Put(':uniqueId/guest-groups/:id/reject-match')
  @UseGuards(JwtAuthGuard)
  rejectMatch(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Body() body: LinkGuestDto,
    @Req() req,
  ) {
    return this.guestService.reject(uniqueId, req.user.id, Number(id), body);
  }

  @Delete(':uniqueId/guest-groups/:id/unlink-rsvp')
  @UseGuards(JwtAuthGuard)
  unlinkRsvp(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Req() req,
  ) {
    return this.guestService.unlink(uniqueId, req.user.id, Number(id));
  }

  // ─── Authenticated: seating tables ───

  @Get(':uniqueId/seating-tables')
  @UseGuards(JwtAuthGuard)
  getSeatingTables(@Param('uniqueId') uniqueId: string, @Req() req) {
    return this.guestGroupService.getSeatingTables(uniqueId, req.user.id);
  }

  @Post(':uniqueId/seating-tables')
  @UseGuards(JwtAuthGuard)
  createSeatingTable(
    @Param('uniqueId') uniqueId: string,
    @Body() body: { name: string; capacity: number },
    @Req() req,
  ) {
    return this.guestGroupService.createSeatingTable(
      uniqueId,
      req.user.id,
      body,
    );
  }

  @Put(':uniqueId/seating-tables/:id')
  @UseGuards(JwtAuthGuard)
  updateSeatingTable(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Body() body: { name?: string; capacity?: number },
    @Req() req,
  ) {
    return this.guestGroupService.updateSeatingTable(
      uniqueId,
      req.user.id,
      Number(id),
      body,
    );
  }

  @Delete(':uniqueId/seating-tables/:id')
  @UseGuards(JwtAuthGuard)
  deleteSeatingTable(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Req() req,
  ) {
    return this.guestGroupService.deleteSeatingTable(
      uniqueId,
      req.user.id,
      Number(id),
    );
  }

  @Post(':uniqueId/seating-tables/:id/assign')
  @UseGuards(JwtAuthGuard)
  assignSeat(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Body() body: { guestGroupId: number; seatNumber?: number },
    @Req() req,
  ) {
    return this.guestGroupService.assignSeat(
      uniqueId,
      req.user.id,
      Number(id),
      body.guestGroupId,
      body.seatNumber,
    );
  }

  @Delete(':uniqueId/seating-tables/:id/assign/:guestGroupId')
  @UseGuards(JwtAuthGuard)
  unassignSeat(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Param('guestGroupId') guestGroupId: string,
    @Req() req,
  ) {
    return this.guestGroupService.unassignSeat(
      uniqueId,
      req.user.id,
      Number(id),
      Number(guestGroupId),
    );
  }
}
