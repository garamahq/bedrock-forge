import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from "class-validator";

export enum FindingStatusEnum {
  NEW = "new",
  INVESTIGATING = "investigating",
  ACKNOWLEDGED = "acknowledged",
  REMEDIATED = "remediated",
  RESOLVED = "resolved",
  IGNORED = "ignored",
  FALSE_POSITIVE = "false_positive",
}

export class FindingTransitionDto {
  @IsEnum(FindingStatusEnum)
  @IsNotEmpty()
  status!: FindingStatusEnum;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class BulkFindingTransitionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];

  @IsEnum(FindingStatusEnum)
  @IsNotEmpty()
  status!: FindingStatusEnum;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
