import {
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Put,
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

  constructor(
    private readonly channelService: ChannelService,
    private readonly listening: ListeningService,
  ) {}

  private guard(req: ReqLike) {
    const ip =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';
    if (!this.limiter.allow(ip)) {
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
   * 공개 채널: GET /api/channels/:handle (로그인 없이 볼 수 있음)
   * 로그인 상태면 viewer: { following, isSelf }를 함께 돌려준다.
   * 팔로워·팔로잉 수는 채널 주인에게만 보여 준다.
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
    const {
      followers: _followers,
      following: _following,
      ...stats
    } = channel.stats;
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
