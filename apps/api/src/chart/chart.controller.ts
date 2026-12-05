import { Controller, Get, Post, Body, Query } from '@nestjs/common';
import { ChartService, ChartTrack, CategoryPlaylist } from './chart.service';

@Controller('chart')
export class ChartController {
  constructor(private readonly chartService: ChartService) {}

  @Get('top')
  async getTopCharts(
    @Query('limit') limit?: string,
  ): Promise<{ success: boolean; count: number; data: ChartTrack[] }> {
    const parsedLimit = limit ? parseInt(limit, 10) : 20;
    const tracks = await this.chartService.applyVideoMappings(
      await this.chartService.getTopCharts(parsedLimit),
    );
    return {
      success: true,
      count: tracks.length,
      data: tracks,
    };
  }

  @Get('popular')
  async getPopularRankings(
    @Query('limit') limit?: string,
  ): Promise<{ success: boolean; count: number; data: ChartTrack[] }> {
    const parsedLimit = limit ? parseInt(limit, 10) : 100;
    const tracks = await this.chartService.applyVideoMappings(
      await this.chartService.getPopularRankings(parsedLimit),
    );
    return {
      success: true,
      count: tracks.length,
      data: tracks,
    };
  }

  @Get('categories')
  async getCategoryPlaylists(): Promise<{
    success: boolean;
    count: number;
    data: CategoryPlaylist[];
  }> {
    const playlists = await this.chartService.applyVideoMappingsToPlaylists(
      await this.chartService.getCuratedCategoryPlaylists(),
    );
    return {
      success: true,
      count: playlists.length,
      data: playlists,
    };
  }

  @Get('youtube-curated')
  async getCuratedYoutubePlaylists(): Promise<{
    success: boolean;
    count: number;
    data: CategoryPlaylist[];
  }> {
    const playlists = await this.chartService.applyVideoMappingsToPlaylists(
      await this.chartService.getCuratedYoutubePlaylists(),
    );
    return {
      success: true,
      count: playlists.length,
      data: playlists,
    };
  }

  // 기존 youtube-curated 경로는 호환성을 위해 유지한다. 새 클라이언트는 후보 생성의
  // 실제 역할을 드러내는 아래 경로를 사용한다.
  @Get('theme-candidates')
  async getThemeCandidates(): Promise<{
    success: boolean;
    count: number;
    data: CategoryPlaylist[];
  }> {
    const playlists = await this.chartService.applyVideoMappingsToPlaylists(
      await this.chartService.getCuratedYoutubePlaylists(),
    );
    return {
      success: true,
      count: playlists.length,
      data: playlists,
    };
  }

  @Post('play-log')
  async recordPlayLog(
    @Body()
    body: {
      custom_title?: string;
      custom_artist?: string;
      searchQuery?: string;
      youtube_video_id?: string;
      playedSec?: number;
      clientId?: string;
      userId?: string;
    },
  ): Promise<{ success: boolean }> {
    this.chartService.recordPlayLog(body || {});
    return { success: true };
  }

  @Post('match-feedback')
  async recordMatchFeedback(
    @Body()
    body: {
      searchQuery?: string;
      youtube_video_id?: string;
      isCorrect: boolean;
      custom_title?: string;
      custom_artist?: string;
      artwork?: string;
      cover?: string;
      userId?: string;
      isGuest?: boolean;
      reason?: string;
    },
  ): Promise<{ success: boolean; message?: string }> {
    return this.chartService.recordMatchFeedback(body || { isCorrect: false });
  }

  /**
   * 재생 중 플레이어 오류(임베드 차단 등) 신고. 서버가 YouTube에서 직접 확인한 뒤
   * 막힌 영상이면 차단 목록에 올리고 대체 영상을 저장해 돌려준다.
   */
  @Post('report-unplayable')
  async reportUnplayable(
    @Body()
    body: {
      searchQuery?: string;
      custom_title?: string;
      custom_artist?: string;
      youtube_video_id?: string;
      durationSec?: number;
      errorCode?: number;
    },
  ): Promise<{
    success: boolean;
    confirmed: boolean;
    alternative: { youtube_video_id: string; durationSec: number } | null;
  }> {
    const result = await this.chartService.reportUnplayableVideo(body || {});
    return { success: true, ...result };
  }

  /**
   * 곡 목록의 최신 영상 ID (관리자 수동 매칭·외부 재생 차단 대체 반영).
   * 앱을 다시 열 때 브라우저에 저장돼 있던 현재 곡·대기열이 예전 영상을 들고 있으면 바꾸는 데 쓴다.
   * 보낸 순서 그대로 돌려준다.
   */
  @Post('resolve-videos')
  async resolveVideos(
    @Body()
    body: {
      tracks?: Array<{
        id?: string | number;
        youtube_video_id?: string;
        durationSec?: number;
        searchQuery?: string;
        custom_title?: string;
        custom_artist?: string;
      }>;
    },
  ): Promise<{
    success: boolean;
    data: Array<{ youtube_video_id?: string; durationSec?: number }>;
  }> {
    const str = (v: unknown, max: number) =>
      typeof v === 'string' ? v.slice(0, max) : undefined;
    const tracks = (Array.isArray(body?.tracks) ? body.tracks : [])
      .slice(0, 500)
      .map((t) => ({
        id: typeof t?.id === 'number' ? t.id : str(t?.id, 200),
        youtube_video_id: str(t?.youtube_video_id, 20),
        durationSec:
          typeof t?.durationSec === 'number' ? t.durationSec : undefined,
        searchQuery: str(t?.searchQuery, 300),
        custom_title: str(t?.custom_title, 300),
        custom_artist: str(t?.custom_artist, 300),
      }));
    const mapped = await this.chartService.applyVideoMappings(tracks);
    return {
      success: true,
      data: mapped.map((t) => ({
        youtube_video_id: t.youtube_video_id,
        durationSec: t.durationSec,
      })),
    };
  }

  @Get('song-mapping')
  async getSongMapping(
    @Query('query') query?: string,
    @Query('trackId') trackId?: string,
  ): Promise<{ success: boolean; data: any }> {
    const data = await this.chartService.getSongMapping(query || '', trackId);
    return { success: true, data };
  }

  @Post('song-mapping')
  async saveSongMapping(
    @Body()
    body: {
      query: string;
      trackId?: string;
      youtube_video_id: string;
      durationSec?: number;
    },
  ): Promise<{ success: boolean; data: any }> {
    return this.chartService.saveSongMapping(
      body || { query: '', youtube_video_id: '' },
    );
  }

  @Post('delete-song-mapping')
  async deleteSongMapping(
    @Body() body: { query?: string; trackId?: string },
  ): Promise<{ success: boolean }> {
    return this.chartService.deleteSongMapping(body.query || '', body.trackId);
  }

  @Get('search-domestic')
  async searchDomestic(
    @Query('q') query?: string,
    @Query('limit') limit?: string,
  ): Promise<{ success: boolean; count: number; data: any[] }> {
    if (!query) return { success: false, count: 0, data: [] };
    const limitNum = limit ? parseInt(limit, 10) : 20;
    const results = await this.chartService.searchDomestic(query, limitNum);
    return {
      success: true,
      count: results.length,
      data: results,
    };
  }

  @Get('search-itunes')
  async searchItunes(
    @Query('q') query?: string,
  ): Promise<{ success: boolean; count: number; data: any[] }> {
    if (!query) return { success: false, count: 0, data: [] };
    const results = await this.chartService.searchItunes(query);
    return {
      success: true,
      count: results.length,
      data: results,
    };
  }

  @Get('search-youtube')
  async searchYoutubeKeyless(
    @Query('q') query?: string,
    @Query('duration') duration?: string,
    @Query('exclude') exclude?: string,
    @Query('playable') playable?: string,
  ): Promise<{ success: boolean; count: number; data: any[] }> {
    if (!query) return { success: false, count: 0, data: [] };
    const targetDurationSec = duration ? parseInt(duration, 10) : 0;
    const excludeVideoIds = exclude
      ? exclude
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      : [];
    let results = await this.chartService.searchYoutubeKeyless(
      query,
      targetDurationSec,
      excludeVideoIds,
    );
    // playable=1: 외부 재생이 되는 첫 후보를 맨 앞으로 (곡을 바로 재생할 때 쓰는 검색)
    if (playable === '1' && results.length > 0) {
      const first = await this.chartService.pickPlayable(results.slice(0, 5));
      if (first) results = [first, ...results.filter((r) => r !== first)];
      results = results.filter(
        (r) => !this.chartService.isVideoBlocked(r.youtube_video_id),
      );
    }
    return {
      success: true,
      count: results.length,
      data: results,
    };
  }

  @Get('clear-cache')
  async clearResolutionCache(): Promise<{
    success: boolean;
    clearedCount: number;
  }> {
    const res = await this.chartService.clearResolutionCache();
    return {
      success: true,
      clearedCount: res.clearedCount,
    };
  }

  @Get('refresh')
  async forceRefresh(
    @Query('clearCache') clearCache?: string,
  ): Promise<{ success: boolean; count: number; data: ChartTrack[] }> {
    const shouldClear = clearCache === 'true' || clearCache === '1';
    const tracks = await this.chartService.forceRefresh(shouldClear);
    return {
      success: true,
      count: tracks.length,
      data: tracks,
    };
  }

  @Get('durations')
  async getVideodurations(
    @Query('ids') ids?: string,
  ): Promise<{ success: boolean; data: Record<string, number> }> {
    if (!ids) return { success: false, data: {} };
    const videoIds = ids
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    if (videoIds.length === 0) return { success: false, data: {} };
    const data = await this.chartService.getDurations(videoIds);
    return { success: true, data };
  }
}
