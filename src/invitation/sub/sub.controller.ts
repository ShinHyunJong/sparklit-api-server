import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { CreateSubDto, UpdateSubDto } from '../dto/sub.dto';
import { SubService } from './sub.service';

// Group invitations (Subs) of a wedding.
@Controller('invitation')
export class SubController {
  constructor(private readonly subService: SubService) {}

  @UseGuards(JwtAuthGuard)
  @Get(':uniqueId/subs')
  list(@Req() req, @Param('uniqueId') uniqueId: string) {
    return this.subService.list(uniqueId, req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Post(':uniqueId/subs')
  create(
    @Req() req,
    @Param('uniqueId') uniqueId: string,
    @Body() body: CreateSubDto,
  ) {
    return this.subService.create(uniqueId, req.user.id, body);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('subs/:subId')
  update(
    @Req() req,
    @Param('subId', ParseIntPipe) subId: number,
    @Body() body: UpdateSubDto,
  ) {
    return this.subService.update(subId, req.user.id, body);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('subs/:subId')
  remove(@Req() req, @Param('subId', ParseIntPipe) subId: number) {
    return this.subService.remove(subId, req.user.id);
  }
}
