import { Module } from '@nestjs/common';
import { ListeningModule } from '../listening/listening.module';
import { ChannelController } from './channel.controller';
import { ChannelService } from './channel.service';

@Module({
  imports: [ListeningModule],
  controllers: [ChannelController],
  providers: [ChannelService],
})
export class ChannelModule {}
