import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateGuestSettingsDto {
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  isPasswordProtected?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  universalPassword?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  accessMode?: string;

  @IsOptional()
  guestListEnabled?: boolean;
}

export class VerifyPasswordDto {
  @IsString()
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;
}
