import {
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Put,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { RateLimiter } from '../listening/supabase-rest';
import { ListeningService } from '../listening/listening.service';
import { ChannelService } from './channel.service';

type ReqLike = { ip?: string; headers: Record<string, string | undefined> };

@Controller('channels')
export class ChannelController {
  // 핸들을 차례로 넣어 보는 수집을 막는다 (IP당 분당 120회)
  private readonly limiter = new RateLimiter(120, 60_000);
  // 검색은 입력하는 동안 여러 번 온다. 채널 열기를 막지 않게 따로 센다
  private readonly searchLimiter = new RateLimiter(120, 60_000);

  constructor(
    private readonly channelService: ChannelService,
    private readonly listening: ListeningService,
  ) {}

  private guard(req: ReqLike, limiter = this.limiter) {
    const ip =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';
    if (!limiter.allow(ip)) {
      throw new HttpException(
        '잠시 후 다시 시도해 주세요.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async requireUser(authorization?: string) {
    const user = await this.listening.resolveUser(authorization);
    if (!user) throw new UnauthorizedException('로그인이 필요합니다.');
    return user;
  }

  /**
   * 리스너 검색: GET /api/channels/search?q=닉네임 | @핸들 (로그인 없이 쓸 수 있음)
   * ':handle'보다 먼저 두어야 한다. search는 예약어라 같은 이름의 채널은 없다.
   */
  @Get('search')
  async search(@Query('q') q: unknown, @Req() req: ReqLike) {
    this.guard(req, this.searchLimiter);
    return { success: true, users: await this.channelService.searchUsers(q) };
  }

  /**
   * 공개 채널: GET /api/channels/:handle (로그인 없이 볼 수 있음)
   * 로그인 상태면 viewer: { following, isSelf }를 함께 돌려준다.
   * 팔로워 수는 누구에게나, 팔로잉 수는 채널 주인에게만 보여 준다.
   */
  @Get(':handle')
  async getChannel(
    @Param('handle') handle: string,
    @Req() req: ReqLike,
    @Headers('authorization') authorization?: string,
  ) {
    this.guard(req);
    const user = await this.listening.resolveUser(authorization);
    const channel = await this.channelService.getChannel(handle, user?.id);
    const viewer = await this.channelService.getViewerState(handle, user);
    if (viewer?.isSelf) return { success: true, ...channel, viewer };
    const { following: _following, ...stats } = channel.stats;
    return { success: true, ...channel, stats, viewer };
  }

  @Get(':handle/followers')
  async followers(
    @Param('handle') handle: string,
    @Req() req: ReqLike,
    @Headers('authorization') authorization?: string,
  ) {
    this.guard(req);
    const user = await this.requireUser(authorization);
    return {
      success: true,
      users: await this.channelService.getFollowers(handle, user),
    };
  }

  @Get(':handle/following')
  async following(
    @Param('handle') handle: string,
    @Req() req: ReqLike,
    @Headers('authorization') authorization?: string,
  ) {
    this.guard(req);
    const user = await this.requireUser(authorization);
    return {
      success: true,
      users: await this.channelService.getFollowing(handle, user),
    };
  }

  @Put(':handle/follow')
  async follow(
    @Param('handle') handle: string,
    @Req() req: ReqLike,
    @Headers('authorization') authorization?: string,
  ) {
    this.guard(req);
    const user = await this.requireUser(authorization);
    return {
      success: true,
      ...(await this.channelService.setFollow(handle, user, true)),
    };
  }

  @Delete(':handle/follow')
  async unfollow(
    @Param('handle') handle: string,
    @Req() req: ReqLike,
    @Headers('authorization') authorization?: string,
  ) {
    this.guard(req);
    const user = await this.requireUser(authorization);
    return {
      success: true,
      ...(await this.channelService.setFollow(handle, user, false)),
    };
  }
}
