import { Controller, Get, Patch, Body } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { MarkReadDto } from '../dto/mark-read.dto';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  findAll() {
    return this.service.findAll();
  }
  @Patch('read')
  markAsRead(@Body() dto: MarkReadDto) {
    return this.service.markAsRead(dto.ids);
  }
}
