import type {IAuthRepository} from '../../contracts/IAuthRepository';

export class SignOut {
  constructor(private authRepository: IAuthRepository) {}

  execute(token: string) {
    return this.authRepository.signOut(token);
  }
}
