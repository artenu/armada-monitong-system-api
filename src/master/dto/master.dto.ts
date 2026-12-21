import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const STATUSES = ['Aktif', 'Nonaktif'];
const statusMessage = 'Status harus Aktif atau Nonaktif';
/** Frontend membandingkan persis dengan "USD"; nilai lain dianggap Rupiah dan bisa salah hitung */
const CURRENCIES = ['IDR', 'USD'];
const currencyMessage = 'Mata uang harus IDR atau USD';

/** Variasi tarif per lokasi di dalam tarif kontrak; field tarif lain disimpan apa adanya */
export class ContractLocationRateCoreDto {
  @IsString({ message: 'Lokasi wajib diisi' })
  location!: string;

  @IsOptional()
  @IsIn(CURRENCIES, { message: currencyMessage })
  currency?: string;
}

/** Field inti master item; field lain (NPWP, PIC, dll) tetap disimpan apa adanya */
export class MasterItemCoreDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  kode?: string;

  @IsString({ message: 'Nama wajib diisi' })
  @MinLength(1, { message: 'Nama wajib diisi' })
  @MaxLength(200)
  nama!: string;

  @IsOptional()
  @IsIn(STATUSES, { message: statusMessage })
  status?: string;
}

export class ContractRateCoreDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  id?: string;

  @IsString({ message: 'Nama customer wajib diisi' })
  @MinLength(1, { message: 'Nama customer wajib diisi' })
  customerName!: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  service?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsIn(STATUSES, { message: statusMessage })
  status?: string;

  @IsOptional()
  @IsIn(CURRENCIES, { message: currencyMessage })
  currency?: string;

  @IsOptional()
  @IsNumber({}, { message: 'Kurs USD harus berupa angka' })
  @Min(1, { message: 'Kurs USD harus lebih dari 0' })
  usdExchangeRate?: number;

  @IsOptional()
  @IsArray({ message: 'Tarif per lokasi harus berupa daftar' })
  @ValidateNested({ each: true })
  @Type(() => ContractLocationRateCoreDto)
  locationRates?: ContractLocationRateCoreDto[];
}

/** Satu baris harga sewa alat berat per rentang tonase (dasar PNBP Jasa Alat Berat) */
export class AlatBeratTierDto {
  @IsNumber({}, { message: 'Tonase awal tier harus berupa angka' })
  @Min(0)
  minTon!: number;

  @IsOptional()
  @IsNumber({}, { message: 'Tonase akhir tier harus berupa angka' })
  @Min(0)
  maxTon?: number;

  @IsNumber({}, { message: 'Harga sewa alat berat harus berupa angka' })
  @Min(0)
  hargaSewa!: number;
}

export class PnbpRateCoreDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  id?: string;

  @IsString({ message: 'Nama pelabuhan wajib diisi' })
  @MinLength(1, { message: 'Nama pelabuhan wajib diisi' })
  portName!: string;

  @IsOptional()
  @IsNumber({}, { message: 'Tarif harus berupa angka' })
  @Min(0)
  barangEksporPerTon?: number;

  @IsOptional()
  @IsNumber({}, { message: 'Tarif harus berupa angka' })
  @Min(0)
  barangDomestikPerTon?: number;

  @IsOptional()
  @IsNumber({}, { message: 'Tarif harus berupa angka' })
  @Min(0)
  pbmPerTon?: number;

  /** RKBM: tarif PNBP Jasa PBM Muatan per MT; kosong = pakai pbmPerTon */
  @IsOptional()
  @IsNumber({}, { message: 'Tarif Jasa PBM Muatan (RKBM) harus berupa angka' })
  @Min(0)
  rkbmPbmPerTon?: number;

  /** PNBP Jasa Alat Berat (PBM) = harga sewa tier x persen ini */
  @IsOptional()
  @IsNumber({}, { message: 'Persentase alat berat harus berupa angka' })
  @Min(0)
  @Max(100)
  alatBeratPercent?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AlatBeratTierDto)
  alatBeratTiers?: AlatBeratTierDto[];

  @IsOptional()
  @IsIn(STATUSES, { message: statusMessage })
  status?: string;
}
