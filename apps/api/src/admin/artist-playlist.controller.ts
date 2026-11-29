import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from './admin.guard';
import {
  ArtistPlaylistService,
  ArtistResolution,
  ArtistTrack,
  MatchResultItem,
  parseArtistRequest,
  parseMatchRequest,
} from './artist-playlist.service';

/** 가수(여러 명 가능)로 플레이리스트 곡 후보 만들기 */
@Controller('admin/artist-tracks')
@UseGuards(AdminGuard)
export class ArtistPlaylistController {
  constructor(private readonly service: ArtistPlaylistService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async build(@Body() body: unknown): Promise<{
    success: boolean;
    data: { artists: ArtistResolution[]; tracks: ArtistTrack[] };
  }> {
    const parsed = parseArtistRequest(body);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const data = await this.service.buildTracks(
      parsed.artists,
      parsed.perArtist,
    );
    return { success: true, data };
  }

  /** 곡 몇 개(최대 5)의 원곡 영상 찾기. 화면이 목록을 받은 뒤 차례로 부른다 */
  @Post('match')
  @HttpCode(HttpStatus.OK)
  async match(
    @Body() body: unknown,
  ): Promise<{ success: boolean; data: MatchResultItem[] }> {
    const parsed = parseMatchRequest(body);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    return {
      success: true,
      data: await this.service.matchTracks(parsed.items),
    };
  }
}
