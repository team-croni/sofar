import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { ChartModule } from '../chart/chart.module';
import { SearchModule } from '../search/search.module';
import { ArtistPlaylistController } from './artist-playlist.controller';
import { ArtistPlaylistService } from './artist-playlist.service';
import { VideoRematchService } from './video-rematch';

@Module({
  imports: [ChartModule, SearchModule],
  controllers: [AdminController, ArtistPlaylistController],
  providers: [AdminService, ArtistPlaylistService, VideoRematchService],
  exports: [AdminService],
})
export class AdminModule {}
