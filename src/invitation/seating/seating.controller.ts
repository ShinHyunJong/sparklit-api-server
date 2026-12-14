import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import {
  AssignSeatDto,
  CreateSeatingTableDto,
  MoveSeatingTablesDto,
  OrderSeatingTablesDto,
  UpdateSeatingTableDto,
} from './seating.dto';
import { SeatingService } from './seating.service';

@Controller('invitation')
@UseGuards(JwtAuthGuard)
export class SeatingController {
  constructor(private readonly seatingService: SeatingService) {}

  @Get(':uniqueId/seating-tables')
  list(@Param('uniqueId') uniqueId: string, @Req() req) {
    return this.seatingService.list(uniqueId, req.user.id);
  }

  @Post(':uniqueId/seating-tables')
  createTable(
    @Param('uniqueId') uniqueId: string,
    @Body() body: CreateSeatingTableDto,
    @Req() req,
  ) {
    return this.seatingService.createTable(uniqueId, req.user.id, body);
  }

  // Declared before ':id' so "order" is not read as an id.
  @Put(':uniqueId/seating-tables/order')
  orderTables(
    @Param('uniqueId') uniqueId: string,
    @Body() body: OrderSeatingTablesDto,
    @Req() req,
  ) {
    return this.seatingService.orderTables(uniqueId, req.user.id, body.ids);
  }

  // Also before ':id'. Where tables sit in the Layout view.
  @Put(':uniqueId/seating-tables/positions')
  moveTables(
    @Param('uniqueId') uniqueId: string,
    @Body() body: MoveSeatingTablesDto,
    @Req() req,
  ) {
    return this.seatingService.moveTables(
      uniqueId,
      req.user.id,
      body.positions,
    );
  }

  @Put(':uniqueId/seating-tables/:id')
  updateTable(
    @Param('uniqueId') uniqueId: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateSeatingTableDto,
    @Req() req,
  ) {
    return this.seatingService.updateTable(uniqueId, req.user.id, id, body);
  }

  @Delete(':uniqueId/seating-tables/:id')
  deleteTable(
    @Param('uniqueId') uniqueId: string,
    @Param('id', ParseIntPipe) id: number,
    @Req() req,
  ) {
    return this.seatingService.deleteTable(uniqueId, req.user.id, id);
  }

  @Post(':uniqueId/seating-tables/:id/assign')
  assign(
    @Param('uniqueId') uniqueId: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: AssignSeatDto,
    @Req() req,
  ) {
    return this.seatingService.assign(uniqueId, req.user.id, id, body);
  }

  @Delete(':uniqueId/seating-tables/assign/:rsvpId/:personIndex')
  unassign(
    @Param('uniqueId') uniqueId: string,
    @Param('rsvpId', ParseIntPipe) rsvpId: number,
    @Param('personIndex', ParseIntPipe) personIndex: number,
    @Req() req,
  ) {
    return this.seatingService.unassign(
      uniqueId,
      req.user.id,
      rsvpId,
      personIndex,
    );
  }
}
