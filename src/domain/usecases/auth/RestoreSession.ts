import type {IAuthRepository} from '../../contracts/IAuthRepository';

export class RestoreSession {
  constructor(private authRepository: IAuthRepository) {}

  execute() {
    return this.authRepository.restoreSession();
  }
}
