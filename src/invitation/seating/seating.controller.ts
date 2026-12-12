import {
  Body,
  Controller,
  Delete,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import {
  CreateSeatingTableDto,
  OrderSeatingTablesDto,
  UpdateSeatingTableDto,
} from './seating.dto';
import { SeatingService } from './seating.service';

@Controller('invitation')
@UseGuards(JwtAuthGuard)
export class SeatingController {
  constructor(private readonly seatingService: SeatingService) {}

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

  @Put(':uniqueId/seating-tables/:id')
  updateTable(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Body() body: UpdateSeatingTableDto,
    @Req() req,
  ) {
    return this.seatingService.updateTable(
      uniqueId,
      req.user.id,
      Number(id),
      body,
    );
  }

  @Delete(':uniqueId/seating-tables/:id')
  deleteTable(
    @Param('uniqueId') uniqueId: string,
    @Param('id') id: string,
    @Req() req,
  ) {
    return this.seatingService.deleteTable(uniqueId, req.user.id, Number(id));
  }
}
